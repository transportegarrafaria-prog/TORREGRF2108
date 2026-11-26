// Função "posicao" — piloto Torre GRF.
//
//   /functions/v1/posicao/<token_envio>    o app Traccar Client manda a posição aqui
//   /functions/v1/posicao/<token_leitura>?placas=AAA1A11,BBB2B22&horas=36
//                                           a torre (Apps Script) lê as posições
//
// O token vai no caminho da URL (não na query) para não colidir com os
// parâmetros que o app acrescenta. Os tokens ficam na tabela config_gps.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { dePedido, normalizarPlaca } from "./parse.ts";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});

// Relê a tabela a cada minuto: trocar um token em config_gps vale sem republicar a função.
let tokens: { envio: string; leitura: string } | null = null;
let lidoEm = 0;
async function carregarTokens() {
  if (tokens && Date.now() - lidoEm < 60_000) return tokens;
  const { data, error } = await db.from("config_gps").select("nome, valor");
  if (error) throw error;
  const m = Object.fromEntries((data ?? []).map((r) => [r.nome, r.valor]));
  tokens = { envio: m.token_envio, leitura: m.token_leitura };
  lidoEm = Date.now();
  return tokens;
}

const json = (corpo: unknown, status = 200) =>
  new Response(JSON.stringify(corpo), { status, headers: { "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  try {
    const url = new URL(req.url);
    const token = url.pathname.split("/").filter(Boolean).pop() ?? "";
    const t = await carregarTokens();

    if (token && token === t.envio) {
      const corpo = req.method === "GET" ? "" : await req.text();
      const posicoes = dePedido(url.searchParams, corpo, req.headers.get("content-type") ?? "");
      if (posicoes.length) {
        const { error } = await db.from("posicoes_celular")
          .upsert(posicoes, { onConflict: "placa,registrado_em", ignoreDuplicates: true });
        if (error) return json({ ok: false, erro: error.message }, 500); // app tenta de novo depois
      }
      // 200 mesmo sem posição válida: senão o app reenvia o mesmo lixo para sempre
      return json({ ok: true, gravadas: posicoes.length });
    }

    if (token && token === t.leitura) {
      const placas = (url.searchParams.get("placas") ?? "").split(",").map(normalizarPlaca).filter(Boolean);
      const horas = Math.min(Math.max(Number(url.searchParams.get("horas")) || 36, 1), 72);
      const desde = new Date(Date.now() - horas * 3600_000).toISOString();

      // faxina: o piloto guarda 30 dias
      await db.from("posicoes_celular").delete()
        .lt("recebido_em", new Date(Date.now() - 30 * 86400_000).toISOString());

      const resultado: Record<string, unknown[]> = {};
      for (const placa of placas.slice(0, 60)) {
        const { data, error } = await db.from("posicoes_celular")
          .select("registrado_em, lat, lon, velocidade_kmh, direcao, precisao_m, bateria, em_movimento")
          .eq("placa", placa).gte("registrado_em", desde)
          .order("registrado_em", { ascending: false }).limit(600);
        if (error) return json({ ok: false, erro: error.message }, 500);
        resultado[placa] = (data ?? []).reverse(); // mais antigo primeiro, como o Eclipse
      }
      return json({ ok: true, desde, posicoes: resultado });
    }

    return json({ ok: false, erro: "token inválido" }, 401);
  } catch (e) {
    return json({ ok: false, erro: String(e) }, 500);
  }
});
