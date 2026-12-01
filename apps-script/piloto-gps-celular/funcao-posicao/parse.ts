// Converte o que o Traccar Client manda em posições normalizadas.
// Aceita os dois formatos do app:
//  - OsmAnd (versões antigas): id, lat, lon, timestamp, speed (nós), bearing,
//    accuracy, batt — na query string ou em corpo form-urlencoded;
//  - JSON (versões novas): {"device_id": "...", "location": {...} | [...]},
//    com coords.speed em m/s.

export interface Posicao {
  placa: string;
  registrado_em: string;
  lat: number;
  lon: number;
  velocidade_kmh: number | null;
  direcao: number | null;
  precisao_m: number | null;
  bateria: number | null;
  em_movimento: boolean | null;
}

export function normalizarPlaca(v: unknown): string {
  return String(v ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function num(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function instante(v: unknown): string | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  const d = Number.isFinite(n) ? new Date(n > 1e12 ? n : n * 1000) : new Date(String(v));
  return isNaN(d.getTime()) ? null : d.toISOString();
}

function valida(p: Posicao): Posicao | null {
  if (!p.placa || p.placa.length < 5) return null;
  if (p.lat === null || p.lon === null) return null;
  if (Math.abs(p.lat) > 90 || Math.abs(p.lon) > 180) return null;
  if (p.lat === 0 && p.lon === 0) return null;
  return p;
}

export function deParametros(q: URLSearchParams): Posicao[] {
  const nos = num(q.get("speed"));
  const p = valida({
    placa: normalizarPlaca(q.get("id") ?? q.get("deviceid")),
    registrado_em: instante(q.get("timestamp")) ?? new Date().toISOString(),
    lat: num(q.get("lat")) as number,
    lon: num(q.get("lon")) as number,
    velocidade_kmh: nos === null ? null : Math.round(nos * 1.852 * 10) / 10,
    direcao: num(q.get("bearing")),
    precisao_m: num(q.get("accuracy")),
    bateria: num(q.get("batt")),
    em_movimento: null,
  });
  return p ? [p] : [];
}

// deno-lint-ignore no-explicit-any
export function deJson(corpo: any): Posicao[] {
  if (!corpo || typeof corpo !== "object") return [];
  const placaRaiz = normalizarPlaca(corpo.device_id ?? corpo.id);
  const locs = Array.isArray(corpo.location) ? corpo.location
    : corpo.location ? [corpo.location]
    : Array.isArray(corpo) ? corpo : [];
  const saida: Posicao[] = [];
  for (const l of locs) {
    const c = l?.coords ?? {};
    const ms = num(c.speed);
    const bat = num(l?.battery?.level);
    const h = num(c.heading);
    const p = valida({
      placa: normalizarPlaca(l?.device_id ?? l?.extras?.device_id) || placaRaiz,
      registrado_em: instante(l?.timestamp) ?? new Date().toISOString(),
      lat: num(c.latitude) as number,
      lon: num(c.longitude) as number,
      velocidade_kmh: ms === null || ms < 0 ? null : Math.round(ms * 3.6 * 10) / 10,
      direcao: h === null || h < 0 ? null : h,
      precisao_m: num(c.accuracy),
      bateria: bat === null || bat < 0 ? null : (bat <= 1 ? Math.round(bat * 100) : bat),
      em_movimento: typeof l?.is_moving === "boolean" ? l.is_moving : null,
    });
    if (p) saida.push(p);
  }
  return saida;
}

// Lê tudo que vier numa requisição do app: query string e/ou corpo.
export function dePedido(query: URLSearchParams, textoCorpo: string, tipo: string): Posicao[] {
  const todas: Posicao[] = [...deParametros(query)];
  const t = (textoCorpo || "").trim();
  if (t) {
    if (tipo.includes("json") || t.startsWith("{") || t.startsWith("[")) {
      try { todas.push(...deJson(JSON.parse(t))); } catch { /* corpo inválido: ignora */ }
    } else if (t.includes("=")) {
      todas.push(...deParametros(new URLSearchParams(t)));
    }
  }
  // mesma placa e mesmo instante só uma vez
  const vistos = new Set<string>();
  return todas.filter((p) => {
    const k = p.placa + "|" + p.registrado_em;
    if (vistos.has(k)) return false;
    vistos.add(k);
    return true;
  });
}
