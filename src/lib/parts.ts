import { supabase } from "@/integrations/supabase/client";
import { compressImage } from "./image-compression";
import { hasFeatureAccess, type FeatureSubject } from "./features";

export const DEFAULT_PART_MARGIN = 30;

export type PartSource = "estoque" | "compra" | "cliente";

export const PART_SOURCE_LABEL: Record<PartSource, string> = {
  estoque: "Do estoque",
  compra: "Comprada para o serviço",
  cliente: "Fornecida pelo cliente",
};

export type PartValues = {
  unitCost: number | null;
  unitPrice: number | null;
  clientUnitValue: number | null;
};

export type ReportPart = {
  id: string;
  activityId: string;
  source: PartSource;
  itemId: string | null;
  name: string;
  unit: string;
  quantity: number;
  supplier: string | null;
  notes: string | null;
  receiptPath: string | null;
  createdBy: string | null;
  createdAt: string;
  reversedAt: string | null;
  reverseReason: string | null;
  /** Só vem para quem pode ver valores. O banco não entrega ao técnico. */
  values: PartValues | null;
};

export type StockOption = { id: string; name: string; sku: string | null; unit: string; currentQuantity: number };

export type NewReportPart = {
  activityId: string;
  source: PartSource;
  quantity: number;
  itemId?: string | null;
  name?: string;
  unit?: string;
  supplier?: string;
  notes?: string;
  unitCost?: number | null;
  clientUnitValue?: number | null;
  receiptPath?: string | null;
};

/** Quem vê custo e preço de peça. O banco aplica a mesma regra em public.can_see_part_values(). */
export function canSeePartValues(s: FeatureSubject): boolean {
  const technicianOnly = s.role === "technician" && !s.isAdmin && !s.isMaster;
  return !technicianOnly && (hasFeatureAccess(s, "financeiro") || hasFeatureAccess(s, "requisicoes"));
}

export function suggestedPrice(cost: number, marginPct: number): number {
  return Math.round(cost * (1 + marginPct / 100) * 100) / 100;
}

/** Aceita "12,50" e "1.234,56" além do formato com ponto. Vazio ou inválido vira null. */
export function parseDecimal(text: string): number | null {
  const t = text.trim();
  if (!t) return null;
  const n = Number(t.includes(",") ? t.replace(/\./g, "").replace(",", ".") : t);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** Peça ativa que será cobrada do cliente e ainda não tem preço. A que o cliente comprou não entra. */
export function isMissingPrice(p: Pick<ReportPart, "source" | "reversedAt" | "values">): boolean {
  return !p.reversedAt && p.source !== "cliente" && p.values != null && !p.values.unitPrice;
}

export function partsTotals(parts: ReportPart[]): { cost: number; price: number; missingPrice: number } {
  let cost = 0;
  let price = 0;
  let missingPrice = 0;
  for (const p of parts) {
    if (p.reversedAt || p.source === "cliente") continue;
    cost += p.quantity * (p.values?.unitCost ?? 0);
    price += p.quantity * (p.values?.unitPrice ?? 0);
    if (isMissingPrice(p)) missingPrice++;
  }
  return { cost, price, missingPrice };
}

const num = (v: unknown): number | null => (v == null ? null : Number(v));

const fromPart = (r: any): ReportPart => {
  const v = Array.isArray(r.values) ? r.values[0] : r.values;
  return {
    id: r.id,
    activityId: r.activity_id,
    source: r.source,
    itemId: r.item_id,
    name: r.name,
    unit: r.unit,
    quantity: Number(r.quantity),
    supplier: r.supplier,
    notes: r.notes,
    receiptPath: r.receipt_path,
    createdBy: r.created_by,
    createdAt: r.created_at,
    reversedAt: r.reversed_at,
    reverseReason: r.reverse_reason,
    values: v ? { unitCost: num(v.unit_cost), unitPrice: num(v.unit_price), clientUnitValue: num(v.client_unit_value) } : null,
  };
};

export async function listReportParts(activityId: string): Promise<ReportPart[]> {
  const { data, error } = await supabase
    .from("service_report_parts")
    .select("*, values:service_report_part_values(unit_cost, unit_price, client_unit_value)")
    .eq("activity_id", activityId)
    .order("created_at");
  if (error) throw error;
  return (data ?? []).map(fromPart);
}

export async function listStockForOs(): Promise<StockOption[]> {
  const { data, error } = await supabase.rpc("list_stock_for_os");
  if (error) throw error;
  return ((data ?? []) as any[]).map((i) => ({
    id: i.id,
    name: i.name,
    sku: i.sku,
    unit: i.unit,
    currentQuantity: Number(i.current_quantity),
  }));
}

export async function addReportPart(p: NewReportPart): Promise<void> {
  const { error } = await supabase.rpc("add_report_part", {
    p_activity_id: p.activityId,
    p_source: p.source,
    p_quantity: p.quantity,
    p_item_id: p.itemId ?? null,
    p_name: p.name ?? null,
    p_unit: p.unit ?? null,
    p_notes: p.notes ?? null,
    p_unit_cost: p.unitCost ?? null,
    p_client_unit_value: p.clientUnitValue ?? null,
    p_receipt_path: p.receiptPath ?? null,
    p_supplier: p.supplier ?? null,
  });
  if (error) throw error;
}

export async function reverseReportPart(partId: string, reason: string): Promise<void> {
  const { error } = await supabase.rpc("reverse_report_part", { p_part_id: partId, p_reason: reason });
  if (error) throw error;
}

export async function setReportPartValues(partId: string, v: PartValues): Promise<void> {
  const { error } = await supabase.rpc("set_report_part_values", {
    p_part_id: partId,
    p_unit_cost: v.unitCost,
    p_unit_price: v.unitPrice,
    p_client_unit_value: v.clientUnitValue,
  });
  if (error) throw error;
}

/** Guarda a nota na pasta de quem enviou: outros técnicos não conseguem abrir. */
export async function uploadPartReceipt(userId: string, activityId: string, file: File): Promise<string> {
  const compressed = await compressImage(file);
  const ext = (compressed.name.split(".").pop() || "bin").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 8) || "bin";
  const path = `${userId}/pecas/${activityId}/${crypto.randomUUID()}.${ext}`;
  const { error } = await supabase.storage
    .from("activity-attachments")
    .upload(path, compressed, { contentType: compressed.type || "application/octet-stream", upsert: false });
  if (error) throw error;
  return path;
}

export async function removePartReceipt(path: string): Promise<void> {
  await supabase.storage.from("activity-attachments").remove([path]);
}

export async function getPartMargin(companyId: string): Promise<number> {
  const { data, error } = await supabase
    .from("company_part_settings")
    .select("default_margin_pct")
    .eq("company_id", companyId)
    .maybeSingle();
  if (error) throw error;
  return data ? Number(data.default_margin_pct) : DEFAULT_PART_MARGIN;
}

export async function savePartMargin(companyId: string, marginPct: number): Promise<void> {
  const { error } = await supabase
    .from("company_part_settings")
    .upsert({ company_id: companyId, default_margin_pct: marginPct, updated_at: new Date().toISOString() });
  if (error) throw error;
}

/**
 * Antes de fechar a OS: avisa se há peça sem preço e deixa a pessoa decidir.
 * Falha na consulta não impede o fechamento, porque o aviso é só um lembrete.
 */
export async function confirmCloseWithParts(activityId: string): Promise<boolean> {
  let missing: ReportPart[] = [];
  try {
    missing = (await listReportParts(activityId)).filter(isMissingPrice);
  } catch (e) {
    console.error("Não foi possível conferir as peças da OS:", e);
    return true;
  }
  if (missing.length === 0) return true;
  const names = missing.map((p) => `• ${p.name}`).join("\n");
  return confirm(`Falta preço em ${missing.length === 1 ? "1 peça" : `${missing.length} peças`} desta OS:\n${names}\n\nFechar mesmo assim?`);
}
