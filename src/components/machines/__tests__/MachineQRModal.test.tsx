import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MachineQRModal } from "../MachineQRModal";

vi.mock("@/hooks/use-access", () => ({
  useAccess: () => ({ planType: "pro", isMaster: false, isAdmin: true, isClient: false }),
}));

vi.mock("@/hooks/use-machines", () => ({
  useMachines: () => ({ regenerateToken: { mutateAsync: vi.fn(), isPending: false } }),
}));

const machine = {
  id: "m1",
  tag: "CUV02",
  manufacturer: "OKUMA",
  model: "GENUS M560V",
  publicToken: "k7Q2xP9aLm4R",
};

describe("MachineQRModal", () => {
  it("mostra a identificação, o cliente e o link pelo código aleatório", () => {
    render(<MachineQRModal isOpen onClose={vi.fn()} machine={machine} clientName="Metalúrgica Vale" />);

    expect(screen.getByText("Etiqueta de QR")).toBeTruthy();
    expect(screen.getByText("CUV02")).toBeTruthy();
    expect(screen.getByText("OKUMA GENUS M560V")).toBeTruthy();
    expect(screen.getByText("Metalúrgica Vale")).toBeTruthy();
    const link = screen.getByRole("link", { name: /Abrir página da máquina/i });
    expect(link.getAttribute("href")).toMatch(/\/m\/k7Q2xP9aLm4R$/);
    expect(screen.getByText(/Gerar novo QR e invalidar o atual/i)).toBeTruthy();
  });

  it("não renderiza quando fechado", () => {
    render(<MachineQRModal isOpen={false} onClose={vi.fn()} machine={machine} />);
    expect(screen.queryByText("Etiqueta de QR")).toBeNull();
  });
});
