import { beforeEach, describe, expect, it, vi } from "vitest";

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc } }));

import { buyRequisition, createRequisition, listRequisitions, requisitionGroup, requisitionTotal } from "../requisitions";

beforeEach(() => rpc.mockReset());

describe("requisitionGroup", () => {
  it("separa o que está em andamento, encerrado e arquivado", () => {
    expect(requisitionGroup({ status: "Aberta", archivedAt: null })).toBe("andamento");
    expect(requisitionGroup({ status: "Comprado", archivedAt: null })).toBe("andamento");
    expect(requisitionGroup({ status: "Recebida", archivedAt: null })).toBe("encerradas");
    expect(requisitionGroup({ status: "Cancelada", archivedAt: null })).toBe("encerradas");
    expect(requisitionGroup({ status: "Aberta", archivedAt: "2027-01-01" })).toBe("arquivadas");
  });
});

describe("requisitionTotal", () => {
  it("soma quantidade vezes valor", () => {
    expect(requisitionTotal([{ quantity: 2, unitCost: 100 }, { quantity: 4, unitCost: 2.5 }])).toBe(210);
  });
  it("não mostra total parcial nem total de lista vazia", () => {
    expect(requisitionTotal([{ quantity: 2, unitCost: 100 }, { quantity: 1, unitCost: null }])).toBeNull();
    expect(requisitionTotal([])).toBeNull();
  });
  it("aceita peça sem custo", () => {
    expect(requisitionTotal([{ quantity: 2, unitCost: 0 }])).toBe(0);
  });
});

describe("chamadas ao banco", () => {
  it("envia o pedido com a OS e os itens", async () => {
    rpc.mockResolvedValue({ data: "id", error: null });
    await createRequisition({ items: [{ name: "Correia", unit: "Un", quantity: 2 }], activityId: "os" });
    expect(rpc).toHaveBeenCalledWith("create_requisition", {
      p_items: [{ item_id: null, name: "Correia", unit: "Un", quantity: 2 }],
      p_notes: null, p_activity_id: "os", p_machine_id: null,
    });
  });
  it("repassa o erro do banco", async () => {
    rpc.mockResolvedValue({ data: null, error: new Error("Informe o fornecedor.") });
    await expect(buyRequisition({ id: "r", supplier: "", boughtOn: "", items: [] })).rejects.toThrow("Informe o fornecedor.");
  });
  it("converte números e mantém item sem valor como nulo", async () => {
    rpc.mockResolvedValue({ data: [{ id: "r", status: "Aberta", items: [{ id: "i", name: "Filtro", unit: "Un", quantity: "3", unit_cost: null }] }], error: null });
    const [r] = await listRequisitions();
    expect(r.items[0]).toMatchObject({ quantity: 3, unitCost: null });
  });
});
