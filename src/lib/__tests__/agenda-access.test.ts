import { describe, it, expect } from "vitest";
import { canCompleteAgendaTask, canManageAgendaEvent, isAdminOf, resolveAgendaCompany, type AgendaRole } from "@/lib/agenda-access";

const A = "empresa-a";
const B = "empresa-b";
const admin: AgendaRole[] = [{ role: "admin", company_id: A }];
const tech: AgendaRole[] = [{ role: "technician", company_id: A }];
const client: AgendaRole[] = [{ role: "user", company_id: A, allowed_features: ["client_portal", "client_id:1"] }];
const master: AgendaRole[] = [{ role: "master", company_id: null }];

describe("agenda: empresa da chamada", () => {
  it("equipe usa sempre a própria empresa e não consegue pedir outra", () => {
    expect(resolveAgendaCompany(admin)).toBe(A);
    expect(resolveAgendaCompany(tech, A)).toBe(A);
    expect(() => resolveAgendaCompany(admin, B)).toThrow("Sem permissão");
    expect(() => resolveAgendaCompany(tech, B)).toThrow("Sem permissão");
  });

  it("só o master escolhe a empresa", () => {
    expect(resolveAgendaCompany(master, B)).toBe(B);
    expect(resolveAgendaCompany(master)).toBeNull();
  });

  it("login de cliente e usuário sem papel não têm agenda, mesmo enviando a empresa", () => {
    expect(resolveAgendaCompany(client, A)).toBeNull();
    expect(resolveAgendaCompany([], A)).toBeNull();
  });
});

describe("agenda: permissão no evento", () => {
  const eventA = { created_by: "outro", company_id: A };
  const eventB = { created_by: "outro", company_id: B };

  it("administrador só vale na empresa do evento", () => {
    expect(isAdminOf(admin, B)).toBe(false);
    expect(canManageAgendaEvent(admin, eventA, "u")).toBe(true);
    expect(canManageAgendaEvent(admin, eventB, "u")).toBe(false);
    expect(canManageAgendaEvent(master, eventB, "u")).toBe(true);
  });

  it("quem criou altera só enquanto for da equipe da empresa", () => {
    expect(canManageAgendaEvent(tech, { created_by: "u", company_id: A }, "u")).toBe(true);
    expect(canManageAgendaEvent(tech, eventA, "u")).toBe(false);
    expect(canManageAgendaEvent(tech, { created_by: "u", company_id: B }, "u")).toBe(false);
    expect(canManageAgendaEvent(client, { created_by: "u", company_id: A }, "u")).toBe(false);
  });

  it("participante da equipe conclui a tarefa; cliente e outra empresa, não", () => {
    expect(canCompleteAgendaTask(tech, eventA, "u", true)).toBe(true);
    expect(canCompleteAgendaTask(tech, eventA, "u", false)).toBe(false);
    expect(canCompleteAgendaTask(tech, eventB, "u", true)).toBe(false);
    expect(canCompleteAgendaTask(client, eventA, "u", true)).toBe(false);
  });
});
