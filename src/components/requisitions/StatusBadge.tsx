import { STATUS_LABEL, type RequisitionStatus } from "@/lib/requisitions";

const DOT: Record<RequisitionStatus, string> = {
  "Aberta": "bg-warning",
  "Aguardando Cotação": "bg-info",
  "Em Aprovação": "bg-info",
  "Comprado": "bg-primary",
  "Recebida": "bg-success",
  "Cancelada": "bg-muted-foreground/50",
  "Fechada": "bg-muted-foreground/50",
};

export function StatusBadge({ status }: { status: RequisitionStatus }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium">
      <span aria-hidden="true" className={`h-2 w-2 rounded-full ${DOT[status]}`} /> {STATUS_LABEL[status]}
    </span>
  );
}
