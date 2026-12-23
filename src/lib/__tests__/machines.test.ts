import { describe, expect, it } from "vitest";
import { machineLabel, machineNameKey, machinePublicUrl, matchesMachine, whatsappUrl, type Machine } from "../machines";

const base: Machine = {
  id: "1",
  companyId: "c",
  clientId: "cl",
  tag: "CUV02",
  manufacturer: "OKUMA",
  model: "GENUS M560V",
  serialNumber: "ML0101-000310",
  year: 2018,
  sector: "USINAGEM",
  criticality: "A",
  notes: "",
  status: "ativa",
  needsReview: false,
  publicToken: "k7Q2xP9aLm4R",
  createdAt: "2026-12-18T00:00:00Z",
};

describe("machineNameKey", () => {
  it("ignora maiúsculas, acentos e espaços repetidos (igual à regra do banco)", () => {
    expect(machineNameKey("  Tôrno   CNC ")).toBe("torno cnc");
    expect(machineNameKey("TORNO CNC")).toBe(machineNameKey("torno  cnc"));
    expect(machineNameKey("Coladeira de Borda")).toBe("coladeira de borda");
  });

  it("trata vazio e nulo", () => {
    expect(machineNameKey("")).toBe("");
    expect(machineNameKey(null)).toBe("");
    expect(machineNameKey(undefined)).toBe("");
  });

  it("não junta grafias realmente diferentes (essas vão para a revisão manual)", () => {
    expect(machineNameKey("CUV02 - OKUMA M560V")).not.toBe(machineNameKey("OKUMA M560-V - CUV02"));
  });
});

describe("machineLabel", () => {
  it("junta identificação com fabricante e modelo", () => {
    expect(machineLabel(base)).toBe("CUV02 · OKUMA GENUS M560V");
  });

  it("usa só a identificação quando não há fabricante/modelo", () => {
    expect(machineLabel({ tag: "TORNO DMG", manufacturer: "", model: "" })).toBe("TORNO DMG");
  });

  it("não repete quando a identificação já contém o modelo (máquinas convertidas)", () => {
    expect(machineLabel({ tag: "TORNO ROMI GL 280", manufacturer: "", model: "ROMI GL 280" })).toBe("TORNO ROMI GL 280");
  });
});

describe("machinePublicUrl", () => {
  it("monta o link pelo código do QR", () => {
    expect(machinePublicUrl("k7Q2xP9aLm4R", "https://app.exemplo")).toBe("https://app.exemplo/m/k7Q2xP9aLm4R");
  });
});

describe("whatsappUrl", () => {
  it("adiciona o DDI 55 quando o telefone vem só com DDD", () => {
    expect(whatsappUrl("(47) 98848-5668", "Oi")).toBe("https://wa.me/5547988485668?text=Oi");
  });
  it("mantém o DDI quando já vem no número", () => {
    expect(whatsappUrl("+55 47 98848-5668", "a b")).toBe("https://wa.me/5547988485668?text=a%20b");
  });
  it("devolve null para telefone vazio ou curto", () => {
    expect(whatsappUrl("", "x")).toBeNull();
    expect(whatsappUrl("1234", "x")).toBeNull();
    expect(whatsappUrl(null, "x")).toBeNull();
  });
});

describe("matchesMachine", () => {
  it("busca por identificação, modelo, série e setor sem diferenciar acentos", () => {
    expect(matchesMachine(base, "cuv")).toBe(true);
    expect(matchesMachine(base, "genus")).toBe(true);
    expect(matchesMachine(base, "000310")).toBe(true);
    expect(matchesMachine(base, "usinágem")).toBe(true);
    expect(matchesMachine(base, "romi")).toBe(false);
    expect(matchesMachine(base, "   ")).toBe(true);
  });
});
