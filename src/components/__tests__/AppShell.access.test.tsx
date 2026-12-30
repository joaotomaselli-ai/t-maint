// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

const state = vi.hoisted(() => ({ path: "/", access: {} as Record<string, unknown> }));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to }: { children?: React.ReactNode; to: string }) => <a href={to}>{children}</a>,
  useRouterState: () => ({ location: { pathname: state.path } }),
  useNavigate: () => vi.fn(),
}));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ user: { id: "u1", email: "u@x.com" }, loading: false, signOut: vi.fn() }) }));
vi.mock("@/hooks/use-theme", () => ({ useTheme: () => ({ theme: "dark", toggleTheme: vi.fn(), isDark: true }) }));
vi.mock("@/hooks/use-money-visibility", () => ({ useMoneyHidden: () => false, toggleMoneyHidden: vi.fn() }));
vi.mock("@/hooks/use-access", () => ({ useAccess: () => state.access }));

import { AppShell } from "@/components/AppShell";

const base = { isLoading: false, isMaster: false, isAdmin: false, isTechnician: false, isClient: false, planType: "pro", isBlocked: false };
const open = (path: string, access: Record<string, unknown>) => {
  state.path = path;
  state.access = { ...base, ...access };
  render(<AppShell><p>conteúdo da página</p></AppShell>);
};
const denied = () => screen.queryByText("Seu login não tem acesso a esta área") !== null;
const shown = () => screen.queryByText("conteúdo da página") !== null;

describe("AppShell: acesso por aba na página aberta pelo endereço", () => {
  beforeEach(() => cleanup());
  afterEach(() => cleanup());

  it("abre Requisições para quem tem a aba, mesmo sem ser administrador", () => {
    open("/requisicoes", { role: "technician", isTechnician: true, allowedFeatures: ["requisicoes"] });
    expect(shown()).toBe(true);
    expect(denied()).toBe(false);
  });

  it("bloqueia a página, e as páginas internas dela, para quem não tem a aba", () => {
    open("/estoque/123", { role: "user", allowedFeatures: ["requisicoes"] });
    expect(denied()).toBe(true);
    expect(shown()).toBe(false);
    expect(document.querySelector('a[href="/estoque"]')).toBeNull();
  });

  it("não mostra a página enquanto o acesso é conferido", () => {
    open("/financeiro", { isLoading: true, role: "user", allowedFeatures: null });
    expect(shown()).toBe(false);
    expect(denied()).toBe(false);
  });

  it("administrador abre tudo; login de cliente não abre telas da equipe", () => {
    open("/financeiro", { role: "admin", isAdmin: true, allowedFeatures: ["sub:cycle:mensal"] });
    expect(shown()).toBe(true);
    cleanup();
    open("/orcamentos", { role: "client", isClient: true, allowedFeatures: ["client_portal", "client_id:x"] });
    expect(denied()).toBe(true);
  });
});
