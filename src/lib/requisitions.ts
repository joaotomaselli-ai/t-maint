import { supabase } from "@/integrations/supabase/client";

export type RequisitionStatus =
  | "Aberta" | "Aguardando Cotação" | "Em Aprovação" | "Comprado" | "Recebida" | "Cancelada"
  /** Só em registros antigos. */
  | "Fechada";

/** Etapas antes da compra, que a pessoa muda à mão. As outras vêm de uma ação registrada. */
export const OPEN_STEPS: RequisitionStatus[] = ["Aberta", "Aguardando Cotação", "Em Aprovação"];

export const STATUS_LABEL: Record<RequisitionStatus, string> = {
  "Aberta": "Aberta",
  "Aguardando Cotação": "Em cotação",
  "Em Aprovação": "Em aprovação",
  "Comprado": "Comprada, a receber",
  "Recebida": "Recebida",
  "Cancelada": "Cancelada",
  "Fechada": "Fechada",
};

export type RequisitionOrigin = "manual" | "os" | "estoque_minimo";

export type RequisitionItem = {
  id: string;
  itemId: string | null;
  name: string;
  unit: string;
  quantity: number;
  unitCost: number | null;
};

export type Requisition = {
  id: string;
  status: RequisitionStatus;
  origin: RequisitionOrigin;
  description: string;
  activityId: string | null;
  orderNumber: string | null;
  clientName: string | null;
  machine: string | null;
  supplier: string | null;
  boughtOn: string | null;
  receivedAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  archivedAt: string | null;
  createdAt: string;
  requestedBy: string | null;
  boughtBy: string | null;
  receivedBy: string | null;
  cancelledBy: string | null;
  quotes: number;
  items: RequisitionItem[];
};

export type RequestedItem = { itemId?: string | null; name: string; unit: string; quantity: number };

export type ReportRequest = {
  id: string;
  status: RequisitionStatus;
  notes: string;
  createdAt: string;
  requestedBy: string | null;
  cancelReason: string | null;
  items: { name: string; unit: string; quantity: number }[];
};

export type RequisitionQuote = {
  id: string;
  requisitionId: string;
  supplier: string;
  value: number;
  storagePath: string | null;
  createdAt: string;
};

export function requisitionGroup(r: Pick<Requisition, "status" | "archivedAt">): "andamento" | "encerradas" | "arquivadas" {
  if (r.archivedAt) return "arquivadas";
  return OPEN_STEPS.includes(r.status) || r.status === "Comprado" ? "andamento" : "encerradas";
}

/** Total da compra. Null enquanto algum item não tem valor. */
export function requisitionTotal(items: Pick<RequisitionItem, "quantity" | "unitCost">[]): number | null {
  if (items.length === 0 || items.some((i) => i.unitCost == null)) return null;
  return items.reduce((sum, i) => sum + i.quantity * (i.unitCost ?? 0), 0);
}

const rpc = async (fn: string, args?: Record<string, unknown>): Promise<any> => {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw error;
  return data;
};

export async function listRequisitions(): Promise<Requisition[]> {
  const data = await rpc("list_requisitions");
  return ((data ?? []) as any[]).map((r) => ({
    id: r.id,
    status: r.status,
    origin: r.origin,
    description: r.description ?? "",
    activityId: r.activity_id,
    orderNumber: r.order_number,
    clientName: r.client_name,
    machine: r.machine,
    supplier: r.supplier,
    boughtOn: r.bought_on,
    receivedAt: r.received_at,
    cancelledAt: r.cancelled_at,
    cancelReason: r.cancel_reason,
    archivedAt: r.archived_at,
    createdAt: r.created_at,
    requestedBy: r.requested_by,
    boughtBy: r.bought_by,
    receivedBy: r.received_by,
    cancelledBy: r.cancelled_by,
    quotes: Number(r.quotes ?? 0),
    items: (r.items ?? []).map((i: any) => ({
      id: i.id,
      itemId: i.item_id,
      name: i.name,
      unit: i.unit,
      quantity: Number(i.quantity),
      unitCost: i.unit_cost == null ? null : Number(i.unit_cost),
    })),
  }));
}

export async function listReportRequests(activityId: string): Promise<ReportRequest[]> {
  const data = await rpc("list_report_requests", { p_activity_id: activityId });
  return ((data ?? []) as any[]).map((r) => ({
    id: r.id,
    status: r.status,
    notes: r.notes ?? "",
    createdAt: r.created_at,
    requestedBy: r.requested_by,
    cancelReason: r.cancel_reason,
    items: (r.items ?? []).map((i: any) => ({ name: i.name, unit: i.unit, quantity: Number(i.quantity) })),
  }));
}

export type NewRequisition = { items: RequestedItem[]; notes?: string; activityId?: string | null; machineId?: string | null };

export async function createRequisition(r: NewRequisition): Promise<void> {
  await rpc("create_requisition", {
    p_items: r.items.map((i) => ({ item_id: i.itemId ?? null, name: i.name, unit: i.unit, quantity: i.quantity })),
    p_notes: r.notes ?? null,
    p_activity_id: r.activityId ?? null,
    p_machine_id: r.machineId ?? null,
  });
}

export const setRequisitionStatus = (id: string, status: RequisitionStatus) =>
  rpc("set_requisition_status", { p_id: id, p_status: status });

export type Purchase = { id: string; supplier: string; boughtOn: string; items: { id: string; quantity: number; unitCost: number }[] };

export const buyRequisition = (p: Purchase) =>
  rpc("buy_requisition", {
    p_id: p.id,
    p_supplier: p.supplier,
    p_bought_on: p.boughtOn || null,
    p_items: p.items.map((i) => ({ id: i.id, quantity: i.quantity, unit_cost: i.unitCost })),
  });

export const receiveRequisition = (id: string, addToReport: boolean) =>
  rpc("receive_requisition", { p_id: id, p_add_to_report: addToReport });

export const cancelRequisition = (id: string, reason: string) => rpc("cancel_requisition", { p_id: id, p_reason: reason });

// --- Cotações ---

const fromQuote = (q: any): RequisitionQuote => ({
  id: q.id,
  requisitionId: q.requisition_id,
  supplier: q.supplier,
  value: Number(q.value),
  storagePath: q.storage_path,
  createdAt: q.created_at,
});

export async function listQuotes(requisitionId: string): Promise<RequisitionQuote[]> {
  const { data, error } = await supabase
    .from("requisition_quotes")
    .select("*")
    .eq("requisition_id", requisitionId)
    .order("value", { ascending: true });
  if (error) throw error;
  return (data ?? []).map(fromQuote);
}

export async function addQuote(q: { requisitionId: string; supplier: string; value: number; file: File | null }): Promise<void> {
  let path: string | null = null;
  if (q.file) {
    const ext = (q.file.name.split(".").pop() || "bin").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 8) || "bin";
    path = `${q.requisitionId}/${crypto.randomUUID()}.${ext}`;
    const up = await supabase.storage.from("quotes").upload(path, q.file);
    if (up.error) throw up.error;
  }
  const { error } = await supabase
    .from("requisition_quotes")
    .insert({ requisition_id: q.requisitionId, supplier: q.supplier, value: q.value, storage_path: path });
  if (error) {
    if (path) await supabase.storage.from("quotes").remove([path]).catch(() => {});
    throw error;
  }
}

export async function deleteQuote(q: RequisitionQuote): Promise<void> {
  const { error } = await supabase.from("requisition_quotes").delete().eq("id", q.id);
  if (error) throw error;
  if (q.storagePath) await supabase.storage.from("quotes").remove([q.storagePath]).catch(() => {});
}

export async function getQuoteFileUrl(path: string): Promise<string> {
  const { data, error } = await supabase.storage.from("quotes").createSignedUrl(path, 60 * 60);
  if (error) throw error;
  return data.signedUrl;
}
