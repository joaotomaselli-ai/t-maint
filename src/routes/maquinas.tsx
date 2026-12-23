import { createFileRoute, Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { format } from "date-fns";
import { ptBR } from "date-fns/locale";
import { AlertTriangle, Cog, Combine, Loader2, MoreHorizontal, Pencil, Plus, QrCode, Search, Trash2, Unlink } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { MachineFormDialog } from "@/components/machines/MachineFormDialog";
import { MachineQRModal } from "@/components/machines/MachineQRModal";
import { useAccess } from "@/hooks/use-access";
import { useClients, useReports } from "@/hooks/use-data";
import { useMachines } from "@/hooks/use-machines";
import type { ServiceReport } from "@/lib/api";
import { machineErrorMessage, machineLabel, matchesMachine, type Machine } from "@/lib/machines";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/maquinas")({ component: Maquinas });

type StatusFilter = "ativas" | "revisar" | "desativadas" | "todas";

const fmtDate = (d: string) => format(new Date(d + "T00:00:00"), "dd/MM/yyyy", { locale: ptBR });

function Maquinas() {
  const { isAdmin, isMaster } = useAccess();
  const canDelete = isAdmin || isMaster;
  const { machines, isLoading, remove, merge, unlinkReport } = useMachines();
  const { clients = [] } = useClients();
  const { reports = [] } = useReports();

  const [search, setSearch] = useState("");
  const [clientFilter, setClientFilter] = useState("todos");
  const [status, setStatus] = useState<StatusFilter>("ativas");

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Machine | null>(null);
  const [qrMachine, setQrMachine] = useState<Machine | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [mergeSource, setMergeSource] = useState<Machine | null>(null);
  const [mergeTarget, setMergeTarget] = useState("");
  const [deleting, setDeleting] = useState<Machine | null>(null);

  const clientName = useMemo(() => new Map(clients.map((c) => [c.id, c.name])), [clients]);

  const reportsByMachine = useMemo(() => {
    const map = new Map<string, ServiceReport[]>();
    for (const r of reports) {
      if (!r.machineId) continue;
      const list = map.get(r.machineId) ?? [];
      list.push(r);
      map.set(r.machineId, list);
    }
    for (const list of map.values()) list.sort((a, b) => b.date.localeCompare(a.date));
    return map;
  }, [reports]);

  const counts = useMemo(
    () => ({
      ativas: machines.filter((m) => m.status === "ativa").length,
      revisar: machines.filter((m) => m.needsReview).length,
      desativadas: machines.filter((m) => m.status === "desativada").length,
      todas: machines.length,
    }),
    [machines],
  );

  const groups = useMemo(() => {
    const filtered = machines.filter((m) => {
      if (status === "ativas" && m.status !== "ativa") return false;
      if (status === "revisar" && !m.needsReview) return false;
      if (status === "desativadas" && m.status !== "desativada") return false;
      if (clientFilter !== "todos" && m.clientId !== clientFilter) return false;
      return matchesMachine(m, search);
    });
    const byClient = new Map<string, Machine[]>();
    for (const m of filtered) {
      const list = byClient.get(m.clientId) ?? [];
      list.push(m);
      byClient.set(m.clientId, list);
    }
    return [...byClient.entries()]
      .map(([clientId, list]) => ({
        clientId,
        name: clientName.get(clientId) ?? "Cliente",
        machines: list.sort((a, b) => a.tag.localeCompare(b.tag, "pt-BR", { numeric: true })),
      }))
      .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
  }, [machines, status, clientFilter, search, clientName]);

  const detail = machines.find((m) => m.id === detailId) ?? null;
  const detailReports = detail ? (reportsByMachine.get(detail.id) ?? []) : [];
  const mergeCandidates = mergeSource
    ? machines.filter((m) => m.clientId === mergeSource.clientId && m.id !== mergeSource.id)
    : [];
  const mergeSourceCount = mergeSource ? (reportsByMachine.get(mergeSource.id)?.length ?? 0) : 0;
  const mergeTargetMachine = machines.find((m) => m.id === mergeTarget);

  const openNew = () => {
    setEditing(null);
    setFormOpen(true);
  };
  const openEdit = (m: Machine) => {
    setEditing(m);
    setFormOpen(true);
  };

  const doMerge = async () => {
    if (!mergeSource || !mergeTarget) return;
    try {
      const moved = await merge.mutateAsync({ sourceId: mergeSource.id, targetId: mergeTarget });
      toast.success(`Máquinas juntadas. ${moved} OS ${moved === 1 ? "movida" : "movidas"}.`);
      if (detailId === mergeSource.id) setDetailId(mergeTarget);
      setMergeSource(null);
      setMergeTarget("");
    } catch (e) {
      toast.error(machineErrorMessage(e));
    }
  };

  const doDelete = async () => {
    if (!deleting) return;
    try {
      await remove.mutateAsync(deleting.id);
      toast.success("Máquina excluída. As OS continuam salvas, sem máquina.");
      if (detailId === deleting.id) setDetailId(null);
      setDeleting(null);
    } catch (e) {
      toast.error(machineErrorMessage(e));
    }
  };

  const doUnlink = async (r: ServiceReport) => {
    try {
      await unlinkReport.mutateAsync(r.id);
      toast.success(`OS #${r.orderNumber} ficou sem máquina.`);
    } catch (e) {
      toast.error(machineErrorMessage(e));
    }
  };

  const STATUS_TABS: { id: StatusFilter; label: string }[] = [
    { id: "ativas", label: "Ativas" },
    { id: "revisar", label: "A revisar" },
    { id: "desativadas", label: "Desativadas" },
    { id: "todas", label: "Todas" },
  ];

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight sm:text-[28px]">Máquinas</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Cadastro dos equipamentos de cada cliente. O histórico e o QR de cada máquina saem daqui.
          </p>
        </div>
        <Button onClick={openNew}>
          <Plus className="mr-1.5 h-4 w-4" /> Nova máquina
        </Button>
      </header>

      {counts.revisar > 0 && status !== "revisar" && (
        <button
          type="button"
          onClick={() => setStatus("revisar")}
          className="flex items-start gap-3 rounded-lg border border-warning/40 bg-warning/10 p-4 text-left transition-transform duration-100 active:scale-[0.99]"
        >
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-warning" />
          <span className="text-sm">
            <strong className="font-semibold">
              {counts.revisar} {counts.revisar === 1 ? "máquina precisa" : "máquinas precisam"} de revisão.
            </strong>{" "}
            <span className="text-muted-foreground">
              Vieram das OS antigas ou foram cadastradas por técnicos em campo. Complete fabricante e modelo e junte as
              duplicadas.
            </span>
          </span>
        </button>
      )}

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar por identificação, modelo, série ou setor"
            className="normal-case pl-9"
            aria-label="Buscar máquina"
          />
        </div>
        <Select value={clientFilter} onValueChange={setClientFilter}>
          <SelectTrigger className="sm:w-64" aria-label="Filtrar por cliente">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="todos">Todos os clientes</SelectItem>
            {clients.map((c) => (
              <SelectItem key={c.id} value={c.id}>
                {c.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div role="tablist" aria-label="Situação" className="-mt-2 flex flex-wrap gap-1.5">
        {STATUS_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={status === t.id}
            onClick={() => setStatus(t.id)}
            className={cn(
              "rounded-md border px-3 py-1.5 text-sm transition-[color,background-color,transform] duration-100 active:scale-[0.97]",
              status === t.id
                ? "border-foreground/20 bg-foreground text-background"
                : "border-border bg-card text-muted-foreground hover:text-foreground",
            )}
          >
            {t.label} <span className="font-mono text-xs opacity-70">{counts[t.id]}</span>
          </button>
        ))}
      </div>

      {isLoading ? (
        <div className="grid gap-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-20 w-full" />
          ))}
        </div>
      ) : machines.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-3 py-12 text-center">
            <Cog className="h-8 w-8 text-muted-foreground" />
            <div>
              <p className="font-medium">Nenhuma máquina cadastrada</p>
              <p className="mt-1 text-sm text-muted-foreground">
                Cadastre as máquinas dos clientes para ligar cada OS ao equipamento e gerar o QR.
              </p>
            </div>
            <Button onClick={openNew}>
              <Plus className="mr-1.5 h-4 w-4" /> Cadastrar a primeira máquina
            </Button>
          </CardContent>
        </Card>
      ) : groups.length === 0 ? (
        <p className="py-10 text-center text-sm text-muted-foreground">Nenhuma máquina encontrada com esses filtros.</p>
      ) : (
        <div className="flex flex-col gap-6">
          {groups.map((g) => (
            <section key={g.clientId} aria-labelledby={`client-${g.clientId}`} className="flex flex-col gap-2">
              <h2 id={`client-${g.clientId}`} className="text-sm font-semibold text-muted-foreground">
                {g.name} <span className="font-mono text-xs font-normal">· {g.machines.length}</span>
              </h2>
              <Card className="divide-y divide-border overflow-hidden">
                {g.machines.map((m) => {
                  const list = reportsByMachine.get(m.id) ?? [];
                  const last = list[0];
                  const detailText = [m.manufacturer, m.model].filter(Boolean).join(" ");
                  return (
                    <div key={m.id} className="flex items-center gap-3 px-4 py-3">
                      <button
                        type="button"
                        onClick={() => setDetailId(m.id)}
                        className="flex min-w-0 flex-1 flex-col items-start gap-1 text-left"
                      >
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="font-medium">{m.tag}</span>
                          {m.criticality && (
                            <Badge
                              variant="outline"
                              className={cn(
                                "font-mono",
                                m.criticality === "A" && "border-destructive/40 text-destructive",
                                m.criticality === "B" && "border-warning/40 text-warning",
                              )}
                              title="Criticidade"
                            >
                              {m.criticality}
                            </Badge>
                          )}
                          {m.needsReview && (
                            <Badge variant="outline" className="border-warning/40 text-warning">
                              A revisar
                            </Badge>
                          )}
                          {m.status === "desativada" && <Badge variant="secondary">Desativada</Badge>}
                        </span>
                        <span className="truncate text-sm text-muted-foreground">
                          {[detailText || "Fabricante e modelo não informados", m.serialNumber && `Série ${m.serialNumber}`, m.sector]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                      </button>
                      <div className="hidden shrink-0 text-right text-sm sm:block">
                        <div className="font-mono">{list.length} OS</div>
                        <div className="text-xs text-muted-foreground">{last ? `última ${fmtDate(last.date)}` : "sem OS"}</div>
                      </div>
                      <Button variant="ghost" size="icon" onClick={() => setQrMachine(m)} aria-label={`QR da máquina ${m.tag}`}>
                        <QrCode className="h-4 w-4" />
                      </Button>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon" aria-label={`Ações da máquina ${m.tag}`}>
                            <MoreHorizontal className="h-4 w-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onClick={() => openEdit(m)}>
                            <Pencil className="mr-2 h-4 w-4" /> Editar
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onClick={() => {
                              setMergeSource(m);
                              setMergeTarget("");
                            }}
                          >
                            <Combine className="mr-2 h-4 w-4" /> Juntar com outra
                          </DropdownMenuItem>
                          {canDelete && (
                            <>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem className="text-destructive focus:text-destructive" onClick={() => setDeleting(m)}>
                                <Trash2 className="mr-2 h-4 w-4" /> Excluir
                              </DropdownMenuItem>
                            </>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  );
                })}
              </Card>
            </section>
          ))}
        </div>
      )}

      <MachineFormDialog open={formOpen} onOpenChange={setFormOpen} clients={clients} machine={editing} />

      {qrMachine && (
        <MachineQRModal
          isOpen
          onClose={() => setQrMachine(null)}
          machine={machines.find((m) => m.id === qrMachine.id) ?? qrMachine}
          clientName={clientName.get(qrMachine.clientId)}
        />
      )}

      {/* Detalhe da máquina com as OS ligadas */}
      <Sheet open={Boolean(detail)} onOpenChange={(o) => !o && setDetailId(null)}>
        <SheetContent className="flex w-full flex-col gap-0 overflow-y-auto p-0 sm:max-w-lg">
          {detail && (
            <>
              <SheetHeader className="border-b border-border p-5 text-left">
                <SheetTitle>{detail.tag}</SheetTitle>
                <SheetDescription>
                  {clientName.get(detail.clientId)}
                  {[detail.manufacturer, detail.model].some(Boolean) && ` · ${[detail.manufacturer, detail.model].filter(Boolean).join(" ")}`}
                </SheetDescription>
                <div className="flex flex-wrap gap-2 pt-2">
                  <Button size="sm" variant="outline" onClick={() => openEdit(detail)}>
                    <Pencil className="mr-1.5 h-3.5 w-3.5" /> Editar
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => setQrMachine(detail)}>
                    <QrCode className="mr-1.5 h-3.5 w-3.5" /> QR
                  </Button>
                </div>
              </SheetHeader>

              <dl className="grid grid-cols-2 gap-x-4 gap-y-3 border-b border-border p-5 text-sm">
                {(
                  [
                    ["Nº de série", detail.serialNumber],
                    ["Ano", detail.year ? String(detail.year) : ""],
                    ["Setor / linha", detail.sector],
                    ["Criticidade", detail.criticality ?? ""],
                  ] as const
                ).map(([k, v]) => (
                  <div key={k}>
                    <dt className="text-xs text-muted-foreground">{k}</dt>
                    <dd className={cn("mt-0.5", !v && "text-muted-foreground")}>{v || "—"}</dd>
                  </div>
                ))}
                {detail.notes && (
                  <div className="col-span-2">
                    <dt className="text-xs text-muted-foreground">Observações</dt>
                    <dd className="mt-0.5 whitespace-pre-line">{detail.notes}</dd>
                  </div>
                )}
              </dl>

              <div className="flex flex-col gap-3 p-5">
                <h3 className="text-sm font-semibold">
                  Ordens de serviço <span className="font-mono text-xs font-normal text-muted-foreground">· {detailReports.length}</span>
                </h3>
                {detailReports.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Nenhuma OS ligada a esta máquina.</p>
                ) : (
                  <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
                    {detailReports.map((r) => (
                      <li key={r.id} className="flex items-start gap-3 p-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2 text-sm">
                            <span className="font-mono">#{r.orderNumber}</span>
                            <span className="text-muted-foreground">{fmtDate(r.date)}</span>
                            <Badge variant="outline" className="capitalize">
                              {r.type}
                            </Badge>
                          </div>
                          <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{r.description || r.summary || "Sem descrição"}</p>
                          {r.machine && machineLabel(detail) !== r.machine && (
                            <p className="mt-1 text-xs text-muted-foreground">Escrito na OS: “{r.machine}”</p>
                          )}
                        </div>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => doUnlink(r)}
                          disabled={unlinkReport.isPending}
                          title="Tirar esta OS da máquina"
                        >
                          <Unlink className="mr-1 h-3.5 w-3.5" /> Desvincular
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
                <Link to="/atividades" className="text-sm text-primary underline-offset-4 hover:underline">
                  Ir para Ordens de serviço
                </Link>
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>

      {/* Juntar duplicadas */}
      <Dialog open={Boolean(mergeSource)} onOpenChange={(o) => !o && setMergeSource(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Juntar máquinas</DialogTitle>
            <DialogDescription>
              Use quando a mesma máquina foi cadastrada duas vezes com nomes diferentes.
            </DialogDescription>
          </DialogHeader>
          {mergeSource && (
            <div className="grid gap-4">
              <div className="grid gap-2">
                <Label htmlFor="merge-target">Manter qual cadastro?</Label>
                <Select value={mergeTarget} onValueChange={setMergeTarget}>
                  <SelectTrigger id="merge-target">
                    <SelectValue placeholder={mergeCandidates.length ? "Selecione" : "Nenhuma outra máquina deste cliente"} />
                  </SelectTrigger>
                  <SelectContent>
                    {mergeCandidates.map((m) => (
                      <SelectItem key={m.id} value={m.id}>
                        {machineLabel(m)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {mergeTargetMachine && (
                <p className="rounded-md border border-border bg-muted/40 p-3 text-sm">
                  {mergeSourceCount === 0 ? "Nenhuma OS" : `${mergeSourceCount} OS`} de <strong>{mergeSource.tag}</strong>{" "}
                  {mergeSourceCount === 1 ? "passa" : "passam"} para <strong>{mergeTargetMachine.tag}</strong>, e o cadastro{" "}
                  <strong>{mergeSource.tag}</strong> é excluído. Uma etiqueta de QR já impressa para ele deixa de funcionar.
                </p>
              )}
            </div>
          )}
          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" onClick={() => setMergeSource(null)} disabled={merge.isPending}>
              Cancelar
            </Button>
            <Button onClick={doMerge} disabled={!mergeTarget || merge.isPending || !canDelete}>
              {merge.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Juntar
            </Button>
          </DialogFooter>
          {!canDelete && <p className="text-xs text-muted-foreground">Só o administrador pode juntar máquinas.</p>}
        </DialogContent>
      </Dialog>

      {/* Excluir */}
      <AlertDialog open={Boolean(deleting)} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Excluir {deleting?.tag}?</AlertDialogTitle>
            <AlertDialogDescription>
              {deleting && (reportsByMachine.get(deleting.id)?.length ?? 0) > 0
                ? `As ${reportsByMachine.get(deleting.id)?.length} OS desta máquina continuam salvas, mas ficam sem máquina. `
                : ""}
              A etiqueta de QR deixa de funcionar. Se a máquina só saiu de uso, prefira desativá-la em Editar.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={remove.isPending}>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                doDelete();
              }}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              disabled={remove.isPending}
            >
              Excluir máquina
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
