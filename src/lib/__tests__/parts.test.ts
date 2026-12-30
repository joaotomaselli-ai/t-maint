import { afterEach, describe, expect, it, vi } from "vitest";

const order = vi.fn();
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { from: () => ({ select: () => ({ eq: () => ({ order }) }) }) },
}));

import { canSeePartValues, confirmCloseWithParts, isMissingPrice, parseDecimal, partsTotals, suggestedPrice, type ReportPart } from "@/lib/parts";

const part = (p: Partial<ReportPart>): ReportPart => ({
  id: "1", activityId: "os", source: "compra", itemId: null, name: "Correia", unit: "Un", quantity: 1, supplier: null, notes: null,
  receiptPath: null, createdBy: null, createdAt: "2026-12-30", reversedAt: null, reverseReason: null,
  values: { unitCost: null, unitPrice: null, clientUnitValue: null }, ...p,
});

describe("peças da OS", () => {
  it("só quem tem Financeiro ou Requisições vê valores, e o técnico nunca", () => {
    expect(canSeePartValues({ role: "admin", isAdmin: true })).toBe(true);
    expect(canSeePartValues({ role: "user", allowedFeatures: ["financeiro"] })).toBe(true);
    expect(canSeePartValues({ role: "user", allowedFeatures: ["atividades", "estoque"] })).toBe(false);
    expect(canSeePartValues({ role: "technician", allowedFeatures: ["financeiro", "requisicoes"] })).toBe(false);
    expect(canSeePartValues({ role: "user", isClient: true, allowedFeatures: ["client_id:x", "financeiro"] })).toBe(false);
  });

  it("sugere preço com a margem e arredonda em centavos", () => {
    expect(suggestedPrice(100, 30)).toBe(130);
    expect(suggestedPrice(9.99, 33)).toBe(13.29);
  });

  it("entende vírgula, ponto de milhar e recusa texto e negativo", () => {
    expect(parseDecimal("12,50")).toBe(12.5);
    expect(parseDecimal("1.234,56")).toBe(1234.56);
    expect(parseDecimal("0.5")).toBe(0.5);
    expect(parseDecimal("")).toBeNull();
    expect(parseDecimal("abc")).toBeNull();
    expect(parseDecimal("-3")).toBeNull();
  });

  it("soma só peças ativas que serão cobradas", () => {
    const priced = { unitCost: 10, unitPrice: 13, clientUnitValue: null };
    expect(partsTotals([
      part({ quantity: 2, values: priced }),
      part({ values: priced, reversedAt: "2026-12-30" }),
      part({ source: "cliente", values: { unitCost: null, unitPrice: null, clientUnitValue: 500 } }),
      part({}),
    ])).toEqual({ cost: 20, price: 26, missingPrice: 1 });
  });

  it("não acusa falta de preço para quem não recebe os valores do banco", () => {
    expect(isMissingPrice(part({ values: null }))).toBe(false);
  });
});

describe("aviso ao fechar a OS", () => {
  afterEach(() => vi.unstubAllGlobals());
  const row = (unit_price: number | null) => ({ id: "1", source: "compra", name: "Correia", quantity: 1, values: { unit_cost: 1, unit_price, client_unit_value: null } });

  it("pergunta quando falta preço e respeita a resposta", async () => {
    const ask = vi.fn(() => false);
    vi.stubGlobal("confirm", ask);
    order.mockResolvedValue({ data: [row(null)], error: null });
    expect(await confirmCloseWithParts("os")).toBe(false);
    expect(ask).toHaveBeenCalledWith(expect.stringContaining("Correia"));
  });

  it("não pergunta com tudo precificado nem quando a consulta falha", async () => {
    const ask = vi.fn(() => false);
    vi.stubGlobal("confirm", ask);
    order.mockResolvedValue({ data: [row(5)], error: null });
    expect(await confirmCloseWithParts("os")).toBe(true);
    vi.spyOn(console, "error").mockImplementation(() => {});
    order.mockResolvedValue({ data: null, error: new Error("rede") });
    expect(await confirmCloseWithParts("os")).toBe(true);
    expect(ask).not.toHaveBeenCalled();
  });
});
