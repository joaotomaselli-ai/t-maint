import { useState } from "react";
import { Plus, ShoppingCart } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useCreateRequisition, useReportRequests } from "@/hooks/use-requisitions";
import { RequestItemsForm } from "./RequestItemsForm";
import { StatusBadge } from "./StatusBadge";

/** Pedido de compra feito de dentro da OS. Mostra o andamento, sem fornecedor nem valor. */
export function ReportRequestsSection({ activityId }: { activityId: string }) {
  const { requests, isLoading, error } = useReportRequests(activityId);
  const create = useCreateRequisition();
  const [adding, setAdding] = useState(false);

  return (
    <section className="grid gap-3 rounded-lg border p-4" aria-labelledby="os-requests-title">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 id="os-requests-title" className="flex items-center gap-2 text-sm font-semibold">
            <ShoppingCart aria-hidden="true" className="h-4 w-4 text-muted-foreground" /> Peças a comprar
          </h3>
          <p className="text-xs text-muted-foreground">O pedido vai na hora para quem cuida das compras.</p>
        </div>
        {!adding && (
          <Button type="button" size="sm" variant="outline" onClick={() => setAdding(true)}>
            <Plus className="mr-1.5 h-4 w-4" /> Pedir peça
          </Button>
        )}
      </div>

      {adding && (
        <div className="rounded-md border bg-muted/30 p-3">
          <RequestItemsForm
            isSaving={create.isPending}
            onCancel={() => setAdding(false)}
            onSubmit={(items, notes) =>
              create.mutate({ items, notes, activityId }, {
                onSuccess: () => {
                  toast.success("Pedido enviado");
                  setAdding(false);
                },
                onError: (e: any) => toast.error(e?.message ?? "Não foi possível enviar o pedido."),
              })
            }
          />
        </div>
      )}

      {isLoading ? (
        <p className="text-sm text-muted-foreground">Carregando pedidos...</p>
      ) : error ? (
        <p className="text-sm text-destructive">Não foi possível carregar os pedidos desta OS.</p>
      ) : requests.length === 0 ? (
        !adding && <p className="text-sm text-muted-foreground">Nenhuma peça pedida nesta OS.</p>
      ) : (
        <ul className="divide-y">
          {requests.map((r) => (
            <li key={r.id} className="flex flex-wrap items-start justify-between gap-2 py-3 first:pt-0 last:pb-0">
              <div className="min-w-0">
                {r.items.map((i, n) => (
                  <p key={n} className="text-sm font-medium">
                    <span className="font-mono">{i.quantity.toLocaleString("pt-BR")} {i.unit}</span> {i.name}
                  </p>
                ))}
                {r.notes && <p className="text-xs text-muted-foreground">{r.notes}</p>}
                <p className="text-xs text-muted-foreground">
                  {new Date(r.createdAt).toLocaleDateString("pt-BR")}{r.requestedBy && ` por ${r.requestedBy}`}
                  {r.cancelReason && ` · Motivo: ${r.cancelReason}`}
                </p>
              </div>
              <StatusBadge status={r.status} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
