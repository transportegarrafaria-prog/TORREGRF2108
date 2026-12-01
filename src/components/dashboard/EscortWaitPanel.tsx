import { ShieldCheck } from "lucide-react";
import type { GrfEscolta } from "@/services/grfApi";
import { horaDeIso, normPlaca } from "@/services/grfTransform";
import { cn } from "@/lib/utils";
import { StatusBadge } from "./ui-bits";

function dur(min: number | null | undefined) {
  const m = Math.max(0, Math.round(min ?? 0));
  const h = Math.floor(m / 60);
  return h ? `${h}h${String(m % 60).padStart(2, "0")}` : `${m} min`;
}

/**
 * Ponto de espera da escolta: quem está aguardando agora, quem já foi
 * liberado hoje e quanto tempo cada um esperou — e, no histórico, a
 * espera média por transportadora para cobrar a escolta.
 */
export function EscortWaitPanel({
  escolta,
  transportadoraFiltro,
}: {
  escolta: GrfEscolta | null;
  transportadoraFiltro: string;
}) {
  const limite = escolta?.limiteMin ?? 60;
  const filtra = (t: string | null | undefined) =>
    transportadoraFiltro === "todas" || !transportadoraFiltro || (t ?? "") === transportadoraFiltro;
  const hoje = (escolta?.hoje ?? []).filter((i) => filtra(i.transportadora));
  const aguardando = hoje.filter((i) => i.aguardando);
  const liberados = hoje.filter((i) => !i.aguardando);
  const media = liberados.length
    ? Math.round(liberados.reduce((s, i) => s + (i.esperaMin ?? 0), 0) / liberados.length)
    : null;
  const maior = hoje.length ? Math.max(...hoje.map((i) => i.esperaMin ?? 0)) : null;
  const resumo = escolta?.resumo ?? null;

  if (!escolta) {
    return (
      <div className="flex flex-col items-center justify-center gap-2 py-10 text-center">
        <ShieldCheck className="size-6 text-subtle" />
        <p className="text-sm text-muted-foreground">
          Aguardando o acompanhamento da escolta ser ligado no script
        </p>
      </div>
    );
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
      <div className="flex min-w-0 flex-col gap-3">
        <dl className="tabular grid grid-cols-2 gap-2 text-center sm:grid-cols-4">
          {[
            {
              k: "Aguardando agora",
              v: String(aguardando.length),
              cor: aguardando.length ? "text-warn" : "text-foreground",
            },
            { k: "Liberados hoje", v: String(liberados.length), cor: "text-ok" },
            {
              k: "Espera média",
              v: media === null ? "—" : dur(media),
              cor: media !== null && media > limite ? "text-crit" : "text-foreground",
            },
            {
              k: "Maior espera",
              v: maior === null ? "—" : dur(maior),
              cor: maior !== null && maior > limite ? "text-crit" : "text-foreground",
            },
          ].map((i) => (
            <div key={i.k} className="rounded-lg bg-card-elevated px-2 py-3">
              <dd className={cn("text-xl font-semibold", i.cor)}>{i.v}</dd>
              <dt className="mt-0.5 text-[10px] tracking-[0.04em] text-subtle uppercase">{i.k}</dt>
            </div>
          ))}
        </dl>

        {hoje.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">
            Nenhum caminhão passou pelo ponto da escolta hoje
          </p>
        ) : (
          <ul className="tabular flex flex-col gap-1.5 text-sm">
            {hoje.map((i) => (
              <li
                key={`${i.data}-${i.placa}`}
                className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3 rounded-lg border border-border bg-card-elevated px-3 py-2"
              >
                <span className="min-w-0">
                  <span className="block truncate font-medium text-foreground">
                    {normPlaca(i.placa)}
                  </span>
                  <span className="block truncate text-[11px] text-subtle">
                    {i.rota || "—"} · {i.transportadora || "—"}
                  </span>
                </span>
                <span className="text-right text-xs whitespace-nowrap text-muted-foreground">
                  chegou {horaDeIso(i.chegada) ?? "—"}
                  <br />
                  {i.aguardando ? "aguardando" : `liberado ${horaDeIso(i.saida) ?? "—"}`}
                </span>
                <StatusBadge
                  label={dur(i.esperaMin)}
                  tone={i.alerta ? "crit" : i.aguardando ? "warn" : "ok"}
                />
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="min-w-0 rounded-xl border border-border bg-card-elevated p-3">
        <p className="text-xs font-semibold tracking-[0.06em] text-foreground uppercase">
          Espera por transportadora
        </p>
        <p className="mt-0.5 text-[11px] text-subtle">
          {resumo
            ? `Últimos ${resumo.dias} dias · ${resumo.liberacoes} liberações · ${resumo.acimaDoLimite} acima de ${limite} min`
            : "Sem liberações registradas ainda"}
        </p>
        {resumo?.transportadoras?.length ? (
          <ul className="tabular mt-3 flex flex-col gap-1.5 text-xs">
            {resumo.transportadoras.map((t) => (
              <li
                key={t.nome ?? "—"}
                className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3"
              >
                <span className="truncate text-foreground">{t.nome || "—"}</span>
                <span className="text-muted-foreground whitespace-nowrap">
                  {t.liberacoes} lib. · maior {dur(t.maiorMin)}
                </span>
                <span
                  className={cn(
                    "w-[58px] text-right font-semibold whitespace-nowrap",
                    (t.mediaMin ?? 0) > limite ? "text-crit" : "text-foreground",
                  )}
                  title="Espera média"
                >
                  {dur(t.mediaMin)}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </div>
  );
}
