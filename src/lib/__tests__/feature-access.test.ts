import { describe, it, expect } from "vitest";
import { ALL_FEATURES, LOGIN_FEATURES, hasFeatureAccess, type FeatureKey, type FeatureSubject } from "@/lib/features";

const granted = (s: FeatureSubject) => ALL_FEATURES.map((f) => f.key).filter((k) => hasFeatureAccess(s, k));

describe("acessos por aba", () => {
  it("administrador e master têm acesso total, mesmo com as marcações de assinatura na lista", () => {
    expect(granted({ role: "admin", allowedFeatures: ["sub:cycle:mensal"] })).toHaveLength(ALL_FEATURES.length);
    expect(granted({ role: "master", allowedFeatures: null })).toHaveLength(ALL_FEATURES.length);
  });

  it("usuário só acessa o que foi marcado; sem lista, acessa tudo", () => {
    expect(granted({ role: "user", allowedFeatures: ["requisicoes"] })).toEqual(["requisicoes"]);
    expect(granted({ role: "user", allowedFeatures: [] })).toEqual([]);
    expect(granted({ role: "user", allowedFeatures: null })).toHaveLength(ALL_FEATURES.length);
  });

  it("técnico sempre tem OS e relatórios, nunca clientes e técnicos", () => {
    expect(granted({ role: "technician", allowedFeatures: null })).toEqual(["atividades", "relatorios"]);
    expect(granted({ role: "technician", allowedFeatures: ["clientes", "tecnicos", "estoque"] })).toEqual([
      "atividades",
      "relatorios",
      "estoque",
    ]);
  });

  it("login de cliente não acessa nenhuma aba da equipe", () => {
    expect(granted({ role: "user", allowedFeatures: ["client_portal", "client_id:x", "orcamentos"] })).toEqual([]);
    expect(granted({ role: "client", isClient: true, allowedFeatures: null })).toEqual([]);
  });

  it("a lista de funções do login não oferece recursos do plano sem tela própria", () => {
    const keys: FeatureKey[] = LOGIN_FEATURES.map((f) => f.key);
    expect(keys).not.toContain("machine_qr");
    expect(keys).not.toContain("portal_cliente");
  });
});
