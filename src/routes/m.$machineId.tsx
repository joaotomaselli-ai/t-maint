import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { format } from "date-fns";
import { ptBR } from "date-fns/locale";
import { AlertTriangle, ClipboardList, MessageCircle, Package, Phone, QrCode, Wrench } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { getPublicMachine, whatsappUrl, type PublicMachine, type PublicMachineReport } from "@/lib/machines";
import { cn } from "@/lib/utils";

// O parâmetro é o código aleatório do QR (ex.: /m/k7Q2xP9aLm4R), não o nome da máquina.
export const Route = createFileRoute("/m/$machineId")({
  component: MachinePublicPage,
  head: () => ({ meta: [{ title: "Histórico da máquina · T-Maint" }, { name: "robots", content: "noindex, nofollow" }] }),
});

type State = { status: "loading" } | { status: "error" } | { status: "notfound" } | { status: "ok"; data: PublicMachine };

const fmtDate = (d: string) => format(new Date(d + "T00:00:00"), "dd 'de' MMM 'de' yyyy", { locale: ptBR });

function MachinePublicPage() {
  const { machineId: token } = Route.useParams();
  const [state, setState] = useState<State>({ status: "loading" });

  useEffect(() => {
    let cancelled = false;
    setState({ status: "loading" });
    getPublicMachine(token)
      .then((data) => !cancelled && setState(data ? { status: "ok", data } : { status: "notfound" }))
      .catch((e) => {
        console.error("Erro ao carregar histórico da máquina:", e);
        if (!cancelled) setState({ status: "error" });
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  return (
    <div className="min-h-dvh bg-background text-foreground">
      <main className="mx-auto flex max-w-2xl flex-col gap-5 px-4 py-6 pb-[calc(24px+env(safe-area-inset-bottom))] sm:py-10">
        {state.status === "loading" && <LoadingView />}
        {state.status === "error" && (
          <Notice
            title="Não foi possível carregar o histórico agora"
            text="Verifique a conexão do celular e tente de novo em instantes."
          />
        )}
        {state.status === "notfound" && (
          <Notice
            title="QR não encontrado"
            text="Esta etiqueta foi substituída ou não é mais válida. Peça ao responsável pela manutenção uma etiqueta nova."
          />
        )}
        {state.status === "ok" && <MachineView data={state.data} />}
        <p className="pt-4 text-center text-xs text-muted-foreground">Histórico gerado pelo T-Maint</p>
      </main>
    </div>
  );
}

function MachineView({ data }: { data: PublicMachine }) {
  const { machine, company, client_name, reports } = data;
  const detail = [machine.manufacturer, machine.model].filter(Boolean).join(" ");
  const last = reports[0];
  const preventivas = reports.filter((r) => r.type === "preventiva").length;
  const corretivas = reports.filter((r) => r.type === "corretiva").length;
  const supportText = `Olá! Preciso de suporte na máquina ${machine.tag}${detail ? ` (${detail})` : ""} — ${client_name}.`;
  const wa = whatsappUrl(company.phone, supportText);
  const tel = company.phone?.replace(/[^\d+]/g, "");

  return (
    <>
      <header className="flex items-center gap-3">
        {company.logo_url ? (
          <img src={company.logo_url} alt="" className="h-10 w-10 rounded-md border border-border bg-white object-contain p-1" />
        ) : (
          <span className="flex h-10 w-10 items-center justify-center rounded-md border border-border bg-card">
            <Wrench className="h-5 w-5 text-muted-foreground" />
          </span>
        )}
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{company.name || "Manutenção"}</p>
          <p className="text-xs text-muted-foreground">Histórico de manutenção</p>
        </div>
      </header>

      <section aria-labelledby="machine-title" className="rounded-lg border border-border bg-card p-5">
        <p className="text-xs font-medium text-muted-foreground">{client_name}</p>
        <h1 id="machine-title" className="mt-1 text-2xl font-semibold tracking-tight">
          {machine.tag}
        </h1>
        {detail && <p className="mt-0.5 text-muted-foreground">{detail}</p>}

        <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 text-sm sm:grid-cols-3">
          {machine.serial_number && <Field label="Nº de série" value={machine.serial_number} mono />}
          {machine.year && <Field label="Ano" value={String(machine.year)} mono />}
          {machine.sector && <Field label="Setor" value={machine.sector} />}
          <Field label="Última manutenção" value={last ? `${fmtDate(last.date)} · ${last.type}` : "Nenhuma registrada"} />
          <Field label="Preventivas" value={String(preventivas)} mono />
          <Field label="Corretivas" value={String(corretivas)} mono />
        </dl>

        {machine.status === "desativada" && (
          <p className="mt-4 rounded-md border border-border bg-muted/50 p-3 text-sm text-muted-foreground">
            Esta máquina está marcada como desativada.
          </p>
        )}

        {(wa || tel) && (
          <div className="mt-5 flex flex-col gap-2 sm:flex-row">
            {wa && (
              <a
                href={wa}
                target="_blank"
                rel="noreferrer"
                className="inline-flex h-12 flex-1 items-center justify-center gap-2 rounded-md bg-primary px-4 font-medium text-primary-foreground transition-transform duration-100 active:scale-[0.97]"
              >
                <MessageCircle className="h-5 w-5" /> Chamar suporte no WhatsApp
              </a>
            )}
            {tel && (
              <a
                href={`tel:${tel}`}
                className="inline-flex h-12 items-center justify-center gap-2 rounded-md border border-border px-4 font-medium transition-transform duration-100 active:scale-[0.97]"
              >
                <Phone className="h-5 w-5" /> Ligar
              </a>
            )}
          </div>
        )}
      </section>

      <section aria-labelledby="history-title" className="flex flex-col gap-3">
        <h2 id="history-title" className="text-base font-semibold">
          Manutenções <span className="font-mono text-sm font-normal text-muted-foreground">· {reports.length}</span>
        </h2>
        {reports.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
            Nenhuma manutenção registrada para esta máquina ainda.
          </p>
        ) : (
          <ol className="flex flex-col gap-3">
            {reports.map((r, i) => (
              <ReportItem key={`${r.order_number}-${r.date}-${i}`} report={r} />
            ))}
          </ol>
        )}
      </section>
    </>
  );
}

function ReportItem({ report: r }: { report: PublicMachineReport }) {
  const preventive = r.type === "preventiva";
  return (
    <li className="rounded-lg border border-border bg-card p-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        <span className="font-medium">{fmtDate(r.date)}</span>
        <span
          className={cn(
            "rounded border px-1.5 py-0.5 text-xs font-medium capitalize",
            preventive ? "border-success/40 text-success" : "border-warning/40 text-warning",
          )}
        >
          {r.type}
        </span>
        {r.order_number && <span className="font-mono text-xs text-muted-foreground">OS #{r.order_number}</span>}
        {r.technician && <span className="text-xs text-muted-foreground">Técnico: {r.technician}</span>}
      </div>

      {r.description && (
        <div className="mt-3">
          <p className="text-xs font-medium text-muted-foreground">Problema / solicitação</p>
          <p className="mt-0.5 whitespace-pre-line text-sm">{r.description}</p>
        </div>
      )}
      {r.summary && (
        <div className="mt-3">
          <p className="text-xs font-medium text-muted-foreground">O que foi feito</p>
          <p className="mt-0.5 whitespace-pre-line text-sm">{r.summary}</p>
        </div>
      )}

      {r.materials.length > 0 && (
        <div className="mt-3">
          <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <Package className="h-3.5 w-3.5" /> Materiais usados
          </p>
          <ul className="mt-1 flex flex-col gap-0.5 text-sm">
            {r.materials.map((m, i) => (
              <li key={i}>
                <span className="font-mono">
                  {Number(m.quantity).toLocaleString("pt-BR")} {m.unit}
                </span>{" "}
                {m.name}
                {m.source === "cliente" && <span className="text-muted-foreground"> (fornecida pelo cliente)</span>}
              </li>
            ))}
          </ul>
        </div>
      )}

      {r.requisitions.length > 0 && (
        <div className="mt-3">
          <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <ClipboardList className="h-3.5 w-3.5" /> Peças requisitadas
          </p>
          <ul className="mt-1 flex flex-col gap-1 text-sm">
            {r.requisitions.map((q, i) => (
              <li key={i} className="flex flex-wrap items-baseline gap-2">
                <span className="whitespace-pre-line">{q.description}</span>
                <span className="rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">{q.status}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </li>
  );
}

function Field({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={cn("mt-0.5", mono && "font-mono")}>{value}</dd>
    </div>
  );
}

function Notice({ title, text }: { title: string; text: string }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-lg border border-border bg-card px-6 py-12 text-center">
      <span className="flex h-12 w-12 items-center justify-center rounded-full bg-muted">
        {title.startsWith("QR") ? <QrCode className="h-6 w-6 text-muted-foreground" /> : <AlertTriangle className="h-6 w-6 text-warning" />}
      </span>
      <h1 className="text-lg font-semibold">{title}</h1>
      <p className="max-w-sm text-sm text-muted-foreground">{text}</p>
    </div>
  );
}

function LoadingView() {
  return (
    <div className="flex flex-col gap-4" aria-busy="true" aria-label="Carregando histórico">
      <Skeleton className="h-10 w-48" />
      <Skeleton className="h-56 w-full" />
      <Skeleton className="h-32 w-full" />
      <Skeleton className="h-32 w-full" />
    </div>
  );
}
