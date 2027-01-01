import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { ExternalLink, Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useMoney } from "@/hooks/use-money-visibility";
import { useRequisitionQuotes, type useRequisitions } from "@/hooks/use-requisitions";
import { getAttachmentUrl, listAttachments } from "@/lib/api";
import { parseDecimal } from "@/lib/parts";
import { OPEN_STEPS, STATUS_LABEL, getQuoteFileUrl, requisitionGroup, requisitionTotal, type Requisition, type RequisitionStatus } from "@/lib/requisitions";
import { StatusBadge } from "./StatusBadge";

const fmtQty = (n: number) => n.toLocaleString("pt-BR", { maximumFractionDigits: 3 });
const fmtInput = (n: number | null) => (n == null ? "" : String(n).replace(".", ","));
const fmtDay = (d: string) => new Date(d.length === 10 ? `${d}T00:00:00` : d).toLocaleDateString("pt-BR");
const today = () => new Date().toLocaleDateString("sv-SE");

/** Abre o arquivo em outra aba. A aba nasce antes da consulta, senão o celular bloqueia. */
async function openFile(getUrl: () => Promise<string>) {
  const tab = window.open("", "_blank");
  try {
    const url = await getUrl();
    if (tab) tab.location.href = url;
  } catch {
    tab?.close();
    toast.error("Não foi possível abrir o arquivo.");
  }
}

type Actions = Pick<ReturnType<typeof useRequisitions>, "setStatus" | "buy" | "receive" | "cancel">;

export function RequisitionDialog({ requisition: r, actions, onClose }: { requisition: Requisition; actions: Actions; onClose: () => void }) {
  const money = useMoney();
  const [mode, setMode] = useState<"view" | "buy" | "cancel">("view");
  const [supplier, setSupplier] = useState(r.supplier ?? "");
  const [reason, setReason] = useState("");
  const [addToReport, setAddToReport] = useState(false);

  const active = requisitionGroup(r) === "andamento";
  const canBuy = active && r.items.length > 0;
  const total = requisitionTotal(r.items);
  const hasStock = r.items.some((i) => i.itemId);
  const hasOther = r.items.some((i) => !i.itemId);
  const fail = (e: any) => void toast.error(e?.message ?? "Não foi possível salvar.");

  const history = [
    `Pedida em ${fmtDay(r.createdAt)}${r.requestedBy ? ` por ${r.requestedBy}` : r.origin === "estoque_minimo" ? " pelo estoque mínimo" : ""}`,
    r.boughtOn && `Comprada em ${fmtDay(r.boughtOn)}${r.supplier ? ` de ${r.supplier}` : ""}${r.boughtBy ? `, por ${r.boughtBy}` : ""}`,
    r.receivedAt && `Recebida em ${fmtDay(r.receivedAt)}${r.receivedBy ? ` por ${r.receivedBy}` : ""}`,
    r.cancelledAt && `Cancelada em ${fmtDay(r.cancelledAt)}${r.cancelledBy ? ` por ${r.cancelledBy}` : ""}: ${r.cancelReason}`,
  ].filter(Boolean) as string[];

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{r.orderNumber ? `Pedido da OS #${r.orderNumber}` : r.origin === "estoque_minimo" ? "Reposição de estoque" : "Pedido de compra"}</DialogTitle>
          <DialogDescription>{[r.clientName, r.machine].filter(Boolean).join(" · ") || "Uso interno ou estoque"}</DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-center gap-2">
          {active && OPEN_STEPS.includes(r.status) ? (
            <>
              <Label htmlFor="req-status" className="text-xs">Etapa</Label>
              <Select value={r.status} onValueChange={(v) => actions.setStatus.mutate({ id: r.id, status: v as RequisitionStatus }, { onError: fail })}>
                <SelectTrigger id="req-status" className="w-44"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {OPEN_STEPS.map((s) => <SelectItem key={s} value={s}>{STATUS_LABEL[s]}</SelectItem>)}
                </SelectContent>
              </Select>
            </>
          ) : (
            <StatusBadge status={r.status} />
          )}
        </div>

        {mode === "buy" ? (
          <BuyForm
            requisition={r}
            supplier={supplier}
            setSupplier={setSupplier}
            isSaving={actions.buy.isPending}
            onCancel={() => setMode("view")}
            onSubmit={(p) => actions.buy.mutate({ id: r.id, ...p }, {
              onSuccess: () => {
                toast.success("Compra registrada");
                setMode("view");
              },
              onError: fail,
            })}
          />
        ) : r.items.length > 0 && (
          <ul className="divide-y rounded-md border px-3">
            {r.items.map((i) => (
              <li key={i.id} className="flex flex-wrap items-baseline justify-between gap-x-4 py-2 text-sm">
                <span>
                  <span className="font-mono">{fmtQty(i.quantity)} {i.unit}</span> <span className="font-medium">{i.name}</span>
                  {i.itemId && <span className="text-xs text-muted-foreground"> · estoque</span>}
                </span>
                {i.unitCost != null && <span className="text-muted-foreground">{money(i.unitCost)} / {i.unit}</span>}
              </li>
            ))}
            {total != null && (
              <li className="flex justify-between py-2 text-sm font-semibold"><span>Total</span><span>{money(total)}</span></li>
            )}
          </ul>
        )}

        {r.description && <p className="whitespace-pre-wrap rounded-md bg-muted/40 p-3 text-sm">{r.description}</p>}
        {r.activityId && <ReportPhotos activityId={r.activityId} />}

        <ul className="grid gap-0.5 text-xs text-muted-foreground">
          {history.map((h) => <li key={h}>{h}</li>)}
        </ul>

        {!r.archivedAt && (
          <Quotes requisitionId={r.id} editable={active} onPick={canBuy ? (s) => { setSupplier(s); setMode("buy"); } : undefined} />
        )}

        {r.status === "Comprado" && mode === "view" && (
          <div className="grid gap-2 rounded-md border bg-muted/30 p-3 text-sm">
            {hasStock && <p>Ao receber, o material do estoque entra no saldo com o valor da compra.</p>}
            {hasOther && r.activityId && (
              <label className="flex min-h-9 cursor-pointer items-center gap-2">
                <input type="checkbox" className="h-4 w-4 accent-primary" checked={addToReport} onChange={(e) => setAddToReport(e.target.checked)} />
                {hasStock ? "Peças fora do estoque já usadas" : "Peças já usadas"}: lançar na OS #{r.orderNumber}
              </label>
            )}
          </div>
        )}

        {mode === "cancel" && (
          <div className="flex flex-wrap items-end gap-2">
            <div className="grid min-w-48 flex-1 gap-1">
              <Label htmlFor="req-cancel" className="text-xs">Por que cancelar? *</Label>
              <Input id="req-cancel" autoFocus value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ex: peça encontrada na oficina" />
            </div>
            <Button variant="outline" size="sm" onClick={() => setMode("view")}>Voltar</Button>
            <Button variant="destructive" size="sm" disabled={!reason.trim() || actions.cancel.isPending} onClick={() => actions.cancel.mutate({ id: r.id, reason }, {
              onSuccess: () => {
                toast.success("Pedido cancelado");
                onClose();
              },
              onError: fail,
            })}>Cancelar pedido</Button>
          </div>
        )}

        {active && mode === "view" && (
          <div className="flex flex-wrap justify-end gap-2 border-t pt-4">
            <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => setMode("cancel")}>Cancelar pedido</Button>
            {canBuy && (
              <Button variant={r.status === "Comprado" ? "outline" : "default"} size="sm" onClick={() => setMode("buy")}>
                {r.status === "Comprado" ? "Corrigir compra" : "Registrar compra"}
              </Button>
            )}
            {r.status === "Comprado" && (
              <Button size="sm" disabled={actions.receive.isPending} onClick={() => actions.receive.mutate({ id: r.id, addToReport: hasOther && addToReport }, {
                onSuccess: () => {
                  toast.success(hasStock ? "Recebida. O saldo do estoque foi atualizado." : "Compra recebida");
                  onClose();
                },
                onError: fail,
              })}>
                {actions.receive.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Chegou, receber
              </Button>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function BuyForm({ requisition: r, supplier, setSupplier, isSaving, onCancel, onSubmit }: {
  requisition: Requisition;
  supplier: string;
  setSupplier: (s: string) => void;
  isSaving: boolean;
  onCancel: () => void;
  onSubmit: (p: { supplier: string; boughtOn: string; items: { id: string; quantity: number; unitCost: number }[] }) => void;
}) {
  const money = useMoney();
  const [boughtOn, setBoughtOn] = useState(r.boughtOn ?? today());
  const [rows, setRows] = useState(r.items.map((i) => ({ id: i.id, name: i.name, unit: i.unit, quantity: fmtInput(i.quantity), cost: fmtInput(i.unitCost) })));
  const change = (id: string, patch: { quantity?: string; cost?: string }) => setRows((rs) => rs.map((x) => (x.id === id ? { ...x, ...patch } : x)));

  const parsed = rows.map((x) => ({ id: x.id, name: x.name, quantity: parseDecimal(x.quantity), unitCost: parseDecimal(x.cost) }));
  const total = parsed.reduce((sum, x) => sum + (x.quantity ?? 0) * (x.unitCost ?? 0), 0);

  const submit = () => {
    if (!supplier.trim()) return void toast.error("Informe o fornecedor.");
    const items: { id: string; quantity: number; unitCost: number }[] = [];
    for (const x of parsed) {
      if (!x.quantity) return void toast.error(`Informe a quantidade de "${x.name}".`);
      if (x.unitCost == null) return void toast.error(`Informe o valor de "${x.name}".`);
      items.push({ id: x.id, quantity: x.quantity, unitCost: x.unitCost });
    }
    onSubmit({ supplier: supplier.trim(), boughtOn, items });
  };

  return (
    <div className="grid gap-4 rounded-md border bg-muted/30 p-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id="buy-supplier" label="Fornecedor *"><Input id="buy-supplier" className="bg-background" value={supplier} onChange={(e) => setSupplier(e.target.value)} /></Field>
        <Field id="buy-date" label="Data da compra"><Input id="buy-date" type="date" className="bg-background" value={boughtOn} onChange={(e) => setBoughtOn(e.target.value)} /></Field>
      </div>
      <ul className="grid gap-3">
        {rows.map((x) => (
          <li key={x.id} className="grid grid-cols-2 gap-2 sm:grid-cols-[1fr_7rem_8rem] sm:items-end">
            <p className="col-span-2 text-sm font-medium sm:col-span-1 sm:pb-2">{x.name}</p>
            <Field id={`buy-qty-${x.id}`} label={`Quantidade (${x.unit})`}><Input id={`buy-qty-${x.id}`} inputMode="decimal" className="bg-background" value={x.quantity} onChange={(e) => change(x.id, { quantity: e.target.value })} /></Field>
            <Field id={`buy-cost-${x.id}`} label="Valor por un. (R$)"><Input id={`buy-cost-${x.id}`} inputMode="decimal" className="bg-background" placeholder="0,00" value={x.cost} onChange={(e) => change(x.id, { cost: e.target.value })} /></Field>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm">Total <strong className="font-semibold">{money(total)}</strong></p>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={onCancel}>Voltar</Button>
          <Button size="sm" disabled={isSaving} onClick={submit}>{isSaving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Salvar compra</Button>
        </div>
      </div>
    </div>
  );
}

function Field({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return <div className="grid gap-1"><Label htmlFor={id} className="text-xs">{label}</Label>{children}</div>;
}

function Quotes({ requisitionId, editable, onPick }: { requisitionId: string; editable: boolean; onPick?: (supplier: string) => void }) {
  const money = useMoney();
  const { quotes, isLoading, addQuote, deleteQuote } = useRequisitionQuotes(requisitionId);
  const [adding, setAdding] = useState(false);
  const [supplier, setSupplier] = useState("");
  const [value, setValue] = useState("");
  const [file, setFile] = useState<File | null>(null);

  const save = () => {
    const amount = parseDecimal(value);
    if (!supplier.trim() || !amount) return void toast.error("Informe o fornecedor e o valor total.");
    addQuote.mutate({ supplier: supplier.trim(), value: amount, file }, {
      onSuccess: () => {
        toast.success("Cotação salva");
        setSupplier("");
        setValue("");
        setFile(null);
        setAdding(false);
      },
      onError: (e: any) => toast.error(e?.message ?? "Não foi possível salvar a cotação."),
    });
  };

  if (!editable && !isLoading && quotes.length === 0) return null;
  return (
    <section className="grid gap-2" aria-labelledby="req-quotes">
      <div className="flex items-center justify-between">
        <h3 id="req-quotes" className="text-sm font-semibold">Cotações</h3>
        {editable && !adding && <Button variant="ghost" size="sm" onClick={() => setAdding(true)}>Adicionar cotação</Button>}
      </div>
      {adding && (
        <div className="grid gap-3 rounded-md border bg-muted/30 p-3 sm:grid-cols-2">
          <Field id="quote-supplier" label="Fornecedor *"><Input id="quote-supplier" className="bg-background" value={supplier} onChange={(e) => setSupplier(e.target.value)} /></Field>
          <Field id="quote-value" label="Valor total (R$) *"><Input id="quote-value" inputMode="decimal" className="bg-background" value={value} onChange={(e) => setValue(e.target.value)} placeholder="0,00" /></Field>
          <Field id="quote-file" label="Arquivo (opcional)"><Input id="quote-file" type="file" accept=".pdf,image/*" className="bg-background" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></Field>
          <div className="flex items-end justify-end gap-2">
            <Button variant="outline" size="sm" onClick={() => setAdding(false)}>Voltar</Button>
            <Button size="sm" disabled={addQuote.isPending} onClick={save}>{addQuote.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Salvar cotação</Button>
          </div>
        </div>
      )}
      {isLoading ? <p className="text-sm text-muted-foreground">Carregando...</p> : quotes.length === 0 ? (
        !adding && <p className="text-sm text-muted-foreground">Nenhuma cotação ainda.</p>
      ) : (
        <ul className="divide-y rounded-md border px-3">
          {quotes.map((q, i) => (
            <li key={q.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
              <span>
                <span className="font-medium">{q.supplier}</span> · {money(q.value)}
                {i === 0 && quotes.length > 1 && <span className="ml-2 text-xs font-medium text-success">Menor valor</span>}
              </span>
              <span className="flex gap-1">
                {q.storagePath && (
                  <Button variant="ghost" size="icon" aria-label={`Abrir cotação de ${q.supplier}`} onClick={() => openFile(() => getQuoteFileUrl(q.storagePath!))}><ExternalLink className="h-4 w-4" /></Button>
                )}
                {editable && (
                  <Button variant="ghost" size="icon" aria-label={`Excluir cotação de ${q.supplier}`} onClick={() => {
                    if (confirm(`Excluir a cotação de ${q.supplier}?`)) deleteQuote.mutate(q, { onError: (e: any) => toast.error(e?.message ?? "Erro ao excluir") });
                  }}><Trash2 className="h-4 w-4" /></Button>
                )}
                {onPick && <Button variant="outline" size="sm" onClick={() => onPick(q.supplier)}>Comprar deste</Button>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Fotos de troca futura anexadas na OS. Quem não lê a OS simplesmente não recebe nenhuma. */
function ReportPhotos({ activityId }: { activityId: string }) {
  const { data = [] } = useQuery({ queryKey: ["attachments", activityId], queryFn: () => listAttachments(activityId) });
  const photos = data.filter((a) => a.kind === "future_replacements");
  if (photos.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {photos.map((a, i) => (
        <Button key={a.id} variant="outline" size="sm" onClick={() => openFile(() => getAttachmentUrl(a.storagePath))}>
          <ExternalLink className="mr-1.5 h-3.5 w-3.5" /> Anexo {i + 1} da OS
        </Button>
      ))}
    </div>
  );
}
