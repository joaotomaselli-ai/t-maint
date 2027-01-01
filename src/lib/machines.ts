import { supabase } from "@/integrations/supabase/client";

// A tabela "machines" ainda não está nos tipos gerados do Supabase.
const db = supabase as any;

export type MachineCriticality = "A" | "B" | "C";
export type MachineStatus = "ativa" | "desativada";

export type Machine = {
  id: string;
  companyId: string;
  clientId: string;
  tag: string;
  manufacturer: string;
  model: string;
  serialNumber: string;
  year: number | null;
  sector: string;
  criticality: MachineCriticality | null;
  notes: string;
  status: MachineStatus;
  needsReview: boolean;
  publicToken: string;
  createdAt: string;
};

export type MachineInput = {
  clientId: string;
  tag: string;
  manufacturer?: string;
  model?: string;
  serialNumber?: string;
  year?: number | null;
  sector?: string;
  criticality?: MachineCriticality | null;
  notes?: string;
  status?: MachineStatus;
  needsReview?: boolean;
};

export const CRITICALITY_LABEL: Record<MachineCriticality, string> = {
  A: "A · para a produção",
  B: "B · afeta a produção",
  C: "C · baixo impacto",
};

/** Mesma regra de public.machine_name_key no banco: sem maiúsculas, acentos e espaços repetidos. */
export function machineNameKey(name: string | null | undefined): string {
  return (name ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** Nome para exibir e para gravar no texto da OS: "CUV02 · Okuma M560V". */
export function machineLabel(m: Pick<Machine, "tag" | "manufacturer" | "model">): string {
  const detail = [m.manufacturer, m.model].map((s) => s?.trim()).filter(Boolean).join(" ");
  if (!detail || machineNameKey(m.tag).includes(machineNameKey(detail))) return m.tag;
  return `${m.tag} · ${detail}`;
}

export function machinePublicUrl(token: string, origin?: string): string {
  const base = origin ?? (typeof window !== "undefined" ? window.location.origin : "https://t-maint.vercel.app");
  return `${base}/m/${encodeURIComponent(token)}`;
}

/** Link de WhatsApp a partir do telefone do prestador. Sem DDI, assume Brasil (55). Null se o telefone for inválido. */
export function whatsappUrl(phone: string | null | undefined, text: string): string | null {
  const digits = (phone ?? "").replace(/\D/g, "");
  if (digits.length < 10) return null;
  const full = digits.length <= 11 ? `55${digits}` : digits;
  return `https://wa.me/${full}?text=${encodeURIComponent(text)}`;
}

/** Filtra por identificação, fabricante, modelo, série ou setor, ignorando acentos e maiúsculas. */
export function matchesMachine(m: Machine, term: string): boolean {
  const t = machineNameKey(term);
  if (!t) return true;
  return [m.tag, m.manufacturer, m.model, m.serialNumber, m.sector].some((v) => machineNameKey(v).includes(t));
}

const fromRow = (r: any): Machine => ({
  id: r.id,
  companyId: r.company_id,
  clientId: r.client_id,
  tag: r.tag ?? "",
  manufacturer: r.manufacturer ?? "",
  model: r.model ?? "",
  serialNumber: r.serial_number ?? "",
  year: r.year ?? null,
  sector: r.sector ?? "",
  criticality: r.criticality ?? null,
  notes: r.notes ?? "",
  status: r.status ?? "ativa",
  needsReview: Boolean(r.needs_review),
  publicToken: r.public_token ?? "",
  createdAt: r.created_at,
});

const blank = (s?: string) => (s && s.trim() ? s.trim() : null);

const toRow = (m: Partial<MachineInput>) => {
  const row: Record<string, unknown> = {};
  if (m.clientId !== undefined) row.client_id = m.clientId;
  if (m.tag !== undefined) row.tag = m.tag.trim();
  if (m.manufacturer !== undefined) row.manufacturer = blank(m.manufacturer);
  if (m.model !== undefined) row.model = blank(m.model);
  if (m.serialNumber !== undefined) row.serial_number = blank(m.serialNumber);
  if (m.year !== undefined) row.year = m.year || null;
  if (m.sector !== undefined) row.sector = blank(m.sector);
  if (m.criticality !== undefined) row.criticality = m.criticality || null;
  if (m.notes !== undefined) row.notes = blank(m.notes);
  if (m.status !== undefined) row.status = m.status;
  if (m.needsReview !== undefined) row.needs_review = m.needsReview;
  return row;
};

/** Traduz erros do banco para mensagens que o usuário entende. */
export function machineErrorMessage(e: unknown): string {
  const err = e as any;
  const msg: string = err?.message ?? String(e);
  if (err?.code === "23505" || msg.includes("machines_client_tag_key")) {
    return "Já existe uma máquina com essa identificação neste cliente.";
  }
  if (msg.includes("row-level security")) return "Você não tem permissão para esta ação.";
  return msg;
}

export async function listMachines(): Promise<Machine[]> {
  const { data, error } = await db.from("machines").select("*").order("tag");
  if (error) throw error;
  return (data ?? []).map(fromRow);
}

export async function createMachine(m: MachineInput): Promise<Machine> {
  const { data, error } = await db.from("machines").insert(toRow(m)).select().single();
  if (error) throw error;
  return fromRow(data);
}

export async function updateMachine(id: string, m: Partial<MachineInput>): Promise<Machine> {
  const { data, error } = await db.from("machines").update(toRow(m)).eq("id", id).select().single();
  if (error) throw error;
  return fromRow(data);
}

export async function deleteMachine(id: string): Promise<void> {
  const { error } = await db.from("machines").delete().eq("id", id);
  if (error) throw error;
}

/** Move as OS da origem para o destino e exclui a origem. Devolve quantas OS foram movidas. */
export async function mergeMachines(sourceId: string, targetId: string): Promise<number> {
  const { data, error } = await db.rpc("merge_machines", { p_source: sourceId, p_target: targetId });
  if (error) throw error;
  return Number(data ?? 0);
}

export async function regenerateMachineToken(id: string): Promise<string> {
  const { data, error } = await db.rpc("regenerate_machine_token", { p_machine_id: id });
  if (error) throw error;
  return String(data);
}

/** Tira a OS da máquina (ex.: "não liberaram a máquina"). */
export async function unlinkReportMachine(reportId: string): Promise<void> {
  const { error } = await db.from("service_reports").update({ machine_id: null }).eq("id", reportId);
  if (error) throw error;
}

export type PublicMachineReport = {
  order_number: string;
  date: string;
  type: "corretiva" | "preventiva" | string;
  description: string;
  summary: string;
  technician: string;
  materials: { name: string; quantity: number; unit: string; source?: "estoque" | "compra" | "cliente" }[];
  requisitions: { description: string; status: string }[];
};

export type PublicMachine = {
  machine: {
    tag: string;
    manufacturer: string | null;
    model: string | null;
    serial_number: string | null;
    year: number | null;
    sector: string | null;
    criticality: MachineCriticality | null;
    status: MachineStatus;
  };
  client_name: string;
  company: { name: string | null; phone: string | null; logo_url: string | null };
  reports: PublicMachineReport[];
};

/** Histórico público pelo código do QR. Funciona sem login. Devolve null se o código não existir. */
export async function getPublicMachine(token: string): Promise<PublicMachine | null> {
  const { data, error } = await db.rpc("get_public_machine", { p_token: token });
  if (error) throw error;
  return (data as PublicMachine | null) ?? null;
}
