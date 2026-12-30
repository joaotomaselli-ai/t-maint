/**
 * Regras de acesso da Agenda. As funções do servidor usam a chave de serviço, que
 * ignora as regras do banco: a empresa e a permissão precisam ser conferidas aqui.
 */
export interface AgendaRole {
  role: string;
  company_id: string | null;
  allowed_features?: string[] | null;
}

export interface AgendaEventOwner {
  created_by: string | null;
  company_id: string | null;
}

const isClientRole = (r: AgendaRole) =>
  r.role === "client" ||
  (r.role === "user" && Boolean(r.allowed_features?.some((f) => f === "client_portal" || f.startsWith("client_id:"))));

export const isMasterCaller = (roles: AgendaRole[]) => roles.some((r) => r.role === "master");

/** Papéis de equipe (sem login de cliente) na empresa informada. */
const staffRolesIn = (roles: AgendaRole[], companyId: string | null) =>
  companyId ? roles.filter((r) => r.company_id === companyId && !isClientRole(r)) : [];

export const isStaffOf = (roles: AgendaRole[], companyId: string | null) => staffRolesIn(roles, companyId).length > 0;

export const isAdminOf = (roles: AgendaRole[], companyId: string | null) =>
  staffRolesIn(roles, companyId).some((r) => r.role === "admin");

/**
 * Empresa em que a chamada vai atuar. Só o master escolhe; os demais usam a própria,
 * e pedir outra é erro. Devolve null para quem não é da equipe de nenhuma empresa.
 */
export function resolveAgendaCompany(roles: AgendaRole[], requested?: string | null): string | null {
  if (isMasterCaller(roles)) return requested ?? roles.find((r) => r.company_id)?.company_id ?? null;
  const staff = roles.filter((r) => r.company_id && !isClientRole(r));
  const own = (staff.find((r) => r.role === "admin") ?? staff[0])?.company_id ?? null;
  if (requested && own && requested !== own) throw new Error("Sem permissão para acessar a agenda desta empresa.");
  return own;
}

/** Alterar e excluir: master, administrador da empresa do evento ou quem o criou e segue na equipe. */
export function canManageAgendaEvent(roles: AgendaRole[], event: AgendaEventOwner, userId: string): boolean {
  if (isMasterCaller(roles) || isAdminOf(roles, event.company_id)) return true;
  return event.created_by === userId && isStaffOf(roles, event.company_id);
}

/** Concluir tarefa: quem pode alterar o evento e também os participantes da equipe. */
export function canCompleteAgendaTask(
  roles: AgendaRole[],
  event: AgendaEventOwner,
  userId: string,
  isParticipant: boolean,
): boolean {
  return canManageAgendaEvent(roles, event, userId) || (isParticipant && isStaffOf(roles, event.company_id));
}
