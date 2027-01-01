import { useMemo, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { RequestItemsForm } from "@/components/requisitions/RequestItemsForm";
import { RequisitionDialog } from "@/components/requisitions/RequisitionDialog";
import { StatusBadge } from "@/components/requisitions/StatusBadge";
import { useClients } from "@/hooks/use-data";
import { useMachines } from "@/hooks/use-machines";
import { useMoney } from "@/hooks/use-money-visibility";
import { useCreateRequisition, useRequisitions } from "@/hooks/use-requisitions";
import { requisitionGroup, requisitionTotal, type Requisition } from "@/lib/requisitions";

export const Route = createFileRoute("/requisicoes")({
  component: Requisicoes,
});

const GROUPS = [
  { key: "andamento", label: "Em andamento", empty: "Nenhum pedido em andamento." },
  { key: "encerradas", label: "Encerradas", empty: "Nenhum pedido encerrado ainda." },
  { key: "arquivadas", label: "Arquivadas", empty: "Nada arquivado." },
] as const;

function Requisicoes() {
  const { requisitions, isLoading, error, ...actions } = useRequisitions();
  const [openId, setOpenId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const selected = requisitions.find((r) => r.id === openId);
  const groups = GROUPS
    .map((g) => ({ ...g, list: requisitions.filter((r) => requisitionGroup(r) === g.key) }))
    .filter((g) => g.key !== "arquivadas" || g.list.length > 0);

  return (
    <div className="space-y-6">
      <header className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight sm:text-[28px]">Requisições</h1>
          <p className="mt-1 text-sm text-muted-foreground">Do pedido da peça até a chegada, com fornecedor e valor.</p>
        </div>
        <Button onClick={() => setCreating(true)} className="shrink-0 gap-2"><Plus className="h-4 w-4" /> Novo pedido</Button>
      </header>

      {isLoading ? (
        <p className="text-sm text-muted-foreground">Carregando pedidos...</p>
      ) : error ? (
        <p className="text-sm text-destructive">Não foi possível carregar os pedidos. Atualize a página.</p>
      ) : (
        <Tabs defaultValue="andamento" className="space-y-4">
          <TabsList>
            {groups.map((g) => (
              <TabsTrigger key={g.key} value={g.key} className="px-2 sm:px-3">{g.label} <span className="ml-1 text-muted-foreground">{g.list.length}</span></TabsTrigger>
            ))}
          </TabsList>
          {groups.map((g) => (
            <TabsContent key={g.key} value={g.key}>
              {g.list.length === 0 ? (
                <p className="py-8 text-center text-sm text-muted-foreground">{g.empty}</p>
              ) : (
                <ul className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
                  {g.list.map((r) => <li key={r.id}><RequisitionCard requisition={r} onOpen={() => setOpenId(r.id)} /></li>)}
                </ul>
              )}
            </TabsContent>
          ))}
        </Tabs>
      )}

      {/* A chave remonta o diálogo depois de salvar a compra, para os campos refletirem o que foi gravado. */}
      {selected && <RequisitionDialog key={`${selected.id}-${selected.status}`} requisition={selected} actions={actions} onClose={() => setOpenId(null)} />}
      {creating && <NewRequisitionDialog onClose={() => setCreating(false)} />}
    </div>
  );
}

function RequisitionCard({ requisition: r, onOpen }: { requisition: Requisition; onOpen: () => void }) {
  const money = useMoney();
  const total = requisitionTotal(r.items);
  const place = [r.orderNumber && `OS #${r.orderNumber}`, r.clientName, r.machine].filter(Boolean).join(" · ");
  const shown = r.items.slice(0, 3);
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex h-full w-full flex-col gap-3 rounded-lg border bg-card p-4 text-left transition-[background-color,transform] duration-[120ms] hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.97]"
    >
      <span className="flex w-full flex-wrap items-center justify-between gap-2">
        {r.archivedAt ? <span className="text-xs text-muted-foreground">Registro antigo</span> : <StatusBadge status={r.status} />}
        <span className="text-xs text-muted-foreground">{new Date(r.createdAt).toLocaleDateString("pt-BR")}</span>
      </span>
      <span className="grid flex-1 content-start gap-0.5 text-sm">
        {shown.map((i) => (
          <span key={i.id}><span className="font-mono">{i.quantity.toLocaleString("pt-BR")} {i.unit}</span> <span className="font-medium">{i.name}</span></span>
        ))}
        {r.items.length > shown.length && <span className="text-xs text-muted-foreground">e mais {r.items.length - shown.length}</span>}
        {r.items.length === 0 && <span className="line-clamp-4 whitespace-pre-wrap">{r.description}</span>}
      </span>
      <span className="flex w-full flex-wrap items-end justify-between gap-2 text-xs text-muted-foreground">
        <span>
          {place || (r.origin === "estoque_minimo" ? "Estoque chegou ao mínimo" : "Uso interno ou estoque")}
          {r.supplier && ` · ${r.supplier}`}
          {r.quotes > 0 && !r.supplier && ` · ${r.quotes} ${r.quotes === 1 ? "cotação" : "cotações"}`}
        </span>
        {total != null && <span className="text-sm font-semibold text-foreground">{money(total)}</span>}
      </span>
    </button>
  );
}

const NONE = "__none__";

function NewRequisitionDialog({ onClose }: { onClose: () => void }) {
  const create = useCreateRequisition();
  const { machines } = useMachines();
  const { clients } = useClients();
  const [machineId, setMachineId] = useState(NONE);

  const options = useMemo(() => {
    const names = new Map(clients.map((c) => [c.id, c.name]));
    return machines
      .filter((m) => m.status === "ativa")
      .map((m) => ({ id: m.id, label: [names.get(m.clientId), m.tag].filter(Boolean).join(" · ") }))
      .sort((a, b) => a.label.localeCompare(b.label, "pt-BR", { numeric: true }));
  }, [machines, clients]);

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Novo pedido de compra</DialogTitle>
          <DialogDescription>Para estoque, uso interno ou uma máquina. Peça de uma OS se pede dentro da própria OS.</DialogDescription>
        </DialogHeader>
        <RequestItemsForm
          isSaving={create.isPending}
          onCancel={onClose}
          onSubmit={(items, notes) =>
            create.mutate({ items, notes, machineId: machineId === NONE ? null : machineId }, {
              onSuccess: () => {
                toast.success("Pedido criado");
                onClose();
              },
              onError: (e: any) => toast.error(e?.message ?? "Não foi possível criar o pedido."),
            })
          }
        >
          <div className="grid gap-1">
            <Label htmlFor="req-machine" className="text-xs">Máquina (opcional)</Label>
            <Select value={machineId} onValueChange={setMachineId}>
              <SelectTrigger id="req-machine"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>Nenhuma, é para estoque ou uso interno</SelectItem>
                {options.map((m) => <SelectItem key={m.id} value={m.id}>{m.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        </RequestItemsForm>
      </DialogContent>
    </Dialog>
  );
}
