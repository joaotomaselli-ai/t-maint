import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState, useMemo } from "react";
import { useInventory, useReports } from "@/hooks/use-data";
import { useAuthorName } from "@/hooks/use-parts";
import { useQuery } from "@tanstack/react-query";
import { listInventoryMovements } from "@/lib/api";
import { useAccess } from "@/hooks/use-access";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ArrowLeft, ArrowDownToLine, ArrowUpFromLine, AlertTriangle, Printer, Edit, Trash2, Loader2, ClipboardCheck, Undo2, Archive, ArchiveRestore } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "sonner";
import { QRCodeSVG } from "qrcode.react";
import { format } from "date-fns";
import { ptBR } from "date-fns/locale";

export const Route = createFileRoute("/estoque/$itemId")({
  component: EstoqueItemPage,
});

function EstoqueItemPage() {
  const { itemId } = Route.useParams();
  const navigate = useNavigate();
  const { planType, isAdmin, isTechnician } = useAccess();
  const { items, upsertItem, deleteItem, createMovement, reverseMovement, adjustCount } = useInventory();
  const { reports } = useReports();
  const authorName = useAuthorName();
  
  const item = useMemo(() => items.find(i => i.id === itemId), [items, itemId]);
  
  const movQuery = useQuery({
    queryKey: ["inventory_movements", itemId],
    queryFn: () => listInventoryMovements(itemId),
    enabled: !!itemId,
  });
  
  const movements = movQuery.data ?? [];
  const reversedIds = useMemo(() => new Set((movQuery.data ?? []).map(m => m.reversalOf).filter(Boolean)), [movQuery.data]);
  const orderNumbers = useMemo(() => new Map(reports.map(r => [r.id, r.orderNumber])), [reports]);

  // Correção em aberto: contagem física ou estorno de uma movimentação.
  const [fix, setFix] = useState<{ kind: "count" } | { kind: "reverse"; movementId: string; label: string } | null>(null);
  const [fixData, setFixData] = useState({ counted: "", reason: "" });

  const [isMoveOpen, setIsMoveOpen] = useState<"IN" | "OUT" | null>(null);
  const [moveData, setMoveData] = useState({ quantity: "", unitCost: "", reason: "", activityId: "none" });

  const [isEditOpen, setIsEditOpen] = useState(false);
  const [editData, setEditData] = useState({ name: "", sku: "", minQuantity: "", unit: "Un", location: "" });

  if (planType === "basic" || !item) {
    return (
      <div className="py-12 text-center">
        <p className="text-muted-foreground">{!item ? "Item não encontrado." : "Acesso restrito."}</p>
        <Button variant="link" onClick={() => navigate({ to: "/estoque" })}>Voltar ao Estoque</Button>
      </div>
    );
  }

  const isNegative = item.currentQuantity < 0;
  const isLow = isNegative || item.minQuantity != null && item.currentQuantity <= item.minQuantity;

  const handleMovement = (e: React.FormEvent) => {
    e.preventDefault();
    const qty = Number(moveData.quantity);
    if (qty <= 0) {
      toast.error("Quantidade inválida");
      return;
    }
    if (isMoveOpen === "OUT" && qty > item.currentQuantity) {
      toast.error("Saldo insuficiente. Se a prateleira tem mais do que o sistema mostra, use “Ajustar contagem”.");
      return;
    }

    createMovement.mutate({
      itemId: item.id,
      type: isMoveOpen!,
      quantity: qty,
      unitCost: isMoveOpen === "IN" ? Number(moveData.unitCost || 0) : item.averageCost,
      activityId: moveData.activityId !== "none" ? moveData.activityId : null,
      reason: moveData.reason || (isMoveOpen === "IN" ? "Entrada Manual" : "Saída Manual")
    }, {
      onSuccess: () => {
        toast.success("Movimentação registrada!");
        setIsMoveOpen(null);
        setMoveData({ quantity: "", unitCost: "", reason: "", activityId: "none" });
      },
      onError: (err: any) => toast.error(err.message)
    });
  };

  const closeFix = () => {
    setFix(null);
    setFixData({ counted: "", reason: "" });
  };

  const handleFix = (e: React.FormEvent) => {
    e.preventDefault();
    if (!fix) return;
    const callbacks = {
      onSuccess: () => {
        toast.success(fix.kind === "count" ? "Contagem ajustada!" : "Movimentação estornada!");
        closeFix();
      },
      onError: (err: any) => toast.error(err.message),
    };
    if (fix.kind === "count") {
      adjustCount.mutate({ itemId: item.id, counted: Number(fixData.counted), reason: fixData.reason }, callbacks);
    } else {
      reverseMovement.mutate({ movementId: fix.movementId, reason: fixData.reason }, callbacks);
    }
  };

  const setArchived = (archived: boolean) => {
    upsertItem.mutate({ id: item.id, archivedAt: archived ? new Date().toISOString() : null }, {
      onSuccess: () => toast.success(archived ? "Material arquivado." : "Material reativado."),
      onError: (err: any) => toast.error(err.message),
    });
  };

  const handleEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editData.name.trim()) return;
    upsertItem.mutate({
      id: item.id,
      name: editData.name,
      sku: editData.sku || null,
      unit: editData.unit,
      location: editData.location || null,
      minQuantity: editData.minQuantity ? Number(editData.minQuantity) : null,
    }, {
      onSuccess: () => {
        toast.success("Item atualizado!");
        setIsEditOpen(false);
      },
      onError: (err: any) => {
        if (err?.code === "23505") {
          toast.error("Já existe um material com este nome.");
        } else {
          toast.error(err.message);
        }
      }
    });
  };

  const printQrCode = () => {
    const printWindow = window.open('', '', 'width=600,height=600');
    if (!printWindow) return;
    printWindow.document.write(`
      <html>
        <head><title>QR Code - ${item.name}</title></head>
        <body style="display:flex;flex-direction:column;align-items:center;justify-content:center;height:100vh;margin:0;font-family:sans-serif;">
          <h2>${item.name}</h2>
          <p>${item.sku ? 'SKU: ' + item.sku : ''}</p>
          <div id="qr-placeholder"></div>
          <script src="https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.min.js"></script>
          <script>
            var typeNumber = 0;
            var errorCorrectionLevel = 'M';
            var qr = qrcode(typeNumber, errorCorrectionLevel);
            qr.addData("${item.qrCodeValue}");
            qr.make();
            document.getElementById('qr-placeholder').innerHTML = qr.createImgTag(5);
          </script>
        </body>
      </html>
    `);
    printWindow.document.close();
    setTimeout(() => { printWindow.print(); }, 500);
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-4">
        <Button variant="ghost" size="icon" onClick={() => navigate({ to: "/estoque" })}>
          <ArrowLeft className="h-5 w-5" />
        </Button>
        <div className="flex-1">
          <h1 className="text-2xl font-bold flex items-center gap-2">
            {item.name}
            {isLow && <AlertTriangle className="h-5 w-5 text-destructive"  />}
          </h1>
          <p className="text-muted-foreground">{item.sku ? `SKU: ${item.sku}` : "Sem código"} • {item.location || "Sem local"}{item.archivedAt ? " • Arquivado" : ""}</p>
        </div>
        {isAdmin && (
          <Button variant="outline" size="sm" onClick={() => {
            setEditData({
              name: item.name,
              sku: item.sku || "",
              minQuantity: item.minQuantity != null ? String(item.minQuantity) : "",
              unit: item.unit,
              location: item.location || ""
            });
            setIsEditOpen(true);
          }}>
            <Edit className="h-4 w-4 mr-2" /> Editar
          </Button>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <div className="md:col-span-2 space-y-6">
          <div className="flex gap-4">
            <Card className="flex-1">
              <CardContent className="p-6 text-center">
                <p className="text-sm text-muted-foreground mb-1">Quantidade em Estoque</p>
                <p className="text-4xl font-bold" style={{ color: isLow ? "var(--destructive)" : "inherit" }}>
                  {item.currentQuantity} <span className="text-lg font-normal text-muted-foreground">{item.unit}</span>
                </p>
                {item.minQuantity != null && (
                  <p className="text-xs text-muted-foreground mt-2">Mínimo: {item.minQuantity} {item.unit}</p>
                )}
                {isNegative && <p className="mt-2 text-xs font-medium text-destructive">Conferir estoque: saiu mais do que havia no sistema</p>}
              </CardContent>
            </Card>
            {!isTechnician && <Card className="flex-1">
              <CardContent className="p-6 text-center">
                <p className="text-sm text-muted-foreground mb-1">Custo Médio Unitário</p>
                <p className="text-3xl font-bold">
                  {new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(item.averageCost)}
                </p>
                <p className="text-xs text-muted-foreground mt-2">
                  Total investido: {new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(item.averageCost * Math.max(0, item.currentQuantity))}
                </p>
              </CardContent>
            </Card>}
          </div>

          <Card>
            <CardHeader className="flex flex-col gap-3 space-y-0 pb-2 sm:flex-row sm:items-center sm:justify-between">
              <CardTitle>Histórico de Movimentações</CardTitle>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={() => setFix({ kind: "count" })}>
                  <ClipboardCheck className="h-4 w-4 mr-2" /> Ajustar contagem
                </Button>
                <Button size="sm" variant="outline" className="text-green-600 hover:text-green-700 hover:bg-green-50 border-green-200" onClick={() => setIsMoveOpen("IN")}>
                  <ArrowDownToLine className="h-4 w-4 mr-2" /> Entrada
                </Button>
                <Button size="sm" variant="outline" className="text-amber-600 hover:text-amber-700 hover:bg-amber-50 border-amber-200" onClick={() => setIsMoveOpen("OUT")}>
                  <ArrowUpFromLine className="h-4 w-4 mr-2" /> Saída
                </Button>
              </div>
            </CardHeader>
            <CardContent>
              {movQuery.isLoading ? <p className="text-sm text-muted-foreground">Carregando...</p> : (
                <div className="space-y-4 mt-4">
                  {movements.length === 0 && <p className="text-sm text-muted-foreground text-center py-4">Nenhuma movimentação registrada.</p>}
                  {movements.map((m: any) => (
                    <div key={m.id} className="flex justify-between items-center gap-3 py-2 border-b last:border-0">
                      <div className="flex items-center gap-3">
                        <div className={`p-2 rounded-full ${m.type === 'IN' ? 'bg-green-100 text-green-700' : 'bg-amber-100 text-amber-700'}`}>
                          {m.type === 'IN' ? <ArrowDownToLine className="h-4 w-4" /> : <ArrowUpFromLine className="h-4 w-4" />}
                        </div>
                        <div>
                          <p className={`text-sm font-medium ${reversedIds.has(m.id) ? "text-muted-foreground line-through" : ""}`}>{m.reason || (m.type === 'IN' ? 'Entrada' : 'Saída')}</p>
                          <p className="text-xs text-muted-foreground">
                            {format(new Date(m.createdAt), "dd/MM/yyyy 'às' HH:mm", { locale: ptBR })}
                            {" · "}{authorName(m.userId)}
                            {m.kind !== "os" && m.activityId && orderNumbers.get(m.activityId) && ` · OS #${orderNumbers.get(m.activityId)}`}
                            {reversedIds.has(m.id) && " · Estornada"}
                          </p>
                          {m.kind !== "os" && m.kind !== "estorno" && !reversedIds.has(m.id) && (
                            <button
                              type="button"
                              onClick={() => setFix({ kind: "reverse", movementId: m.id, label: `${m.type === "IN" ? "Entrada" : "Saída"} de ${m.quantity} ${item.unit}` })}
                              className="mt-1 inline-flex min-h-8 items-center gap-1 text-xs text-primary hover:underline"
                            >
                              <Undo2 aria-hidden="true" className="h-3 w-3" /> Estornar
                            </button>
                          )}
                        </div>
                      </div>
                      <div className="text-right">
                        <p className={`font-medium ${m.type === 'IN' ? 'text-green-600' : 'text-amber-600'}`}>
                          {m.type === 'IN' ? '+' : '-'}{m.quantity} {item.unit}
                        </p>
                        {!isTechnician && m.type === 'IN' && m.unitCost > 0 && (
                          <p className="text-xs text-muted-foreground">{new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(m.unitCost)} / un</p>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>QR Code do Item</CardTitle>
              <CardDescription>Cole na prateleira para acesso rápido via celular.</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col items-center gap-4">
              <div className="p-4 bg-white border rounded-lg">
                <QRCodeSVG value={item.qrCodeValue || ""} size={180} />
              </div>
              <Button variant="outline" className="w-full gap-2" onClick={printQrCode}>
                <Printer className="h-4 w-4" /> Imprimir Etiqueta
              </Button>
            </CardContent>
          </Card>

          {isAdmin && (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">{movements.length > 0 ? "Arquivar material" : "Excluir material"}</CardTitle>
              </CardHeader>
              <CardContent>
                {movements.length > 0 || item.archivedAt ? <>
                  <p className="mb-3 text-sm text-muted-foreground">
                    {item.archivedAt ? "Este material não aparece mais na lista nem nas OS." : "Sai da lista e das OS, mas o histórico fica guardado."}
                  </p>
                  <Button variant="outline" className="w-full gap-2" disabled={upsertItem.isPending} onClick={() => setArchived(!item.archivedAt)}>
                    {item.archivedAt ? <><ArchiveRestore className="h-4 w-4" /> Reativar</> : <><Archive className="h-4 w-4" /> Arquivar</>}
                  </Button>
                </> : <Button variant="destructive" className="w-full gap-2" onClick={() => {
                  if (confirm("Excluir este material? Ele ainda não tem nenhuma movimentação.")) {
                    deleteItem.mutate(item.id, {
                      onSuccess: () => navigate({ to: "/estoque" }),
                      onError: (err: any) => toast.error(err.message),
                    });
                  }
                }}>
                  <Trash2 className="h-4 w-4" /> Excluir Item
                </Button>}
              </CardContent>
            </Card>
          )}
        </div>
      </div>

      <Dialog open={!!isMoveOpen} onOpenChange={(op) => !op && setIsMoveOpen(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Registrar {isMoveOpen === "IN" ? "Entrada" : "Saída"} de Estoque</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleMovement} className="space-y-4 pt-4">
            <div className="grid gap-2">
              <Label>Quantidade ({item.unit}) *</Label>
              <Input type="number" step="0.01" min="0.01" value={moveData.quantity} onChange={e => setMoveData({...moveData, quantity: e.target.value})} required />
            </div>
            
            {isMoveOpen === "IN" && (
              <div className="grid gap-2">
                <Label>Custo Unitário (R$) *</Label>
                <Input type="number" step="0.01" min="0" value={moveData.unitCost} onChange={e => setMoveData({...moveData, unitCost: e.target.value})} required />
              </div>
            )}

            {isMoveOpen === "OUT" && (
              <div className="grid gap-2">
                <Label>Vincular a Ordem de Serviço (Opcional)</Label>
                <Select value={moveData.activityId} onValueChange={v => setMoveData({...moveData, activityId: v})}>
                  <SelectTrigger>
                    <SelectValue placeholder="Selecione uma OS" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Nenhuma (Uso Interno)</SelectItem>
                    {reports.map(r => (
                      <SelectItem key={r.id} value={r.id}>OS #{r.orderNumber}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            <div className="grid gap-2">
              <Label>Motivo / Observação</Label>
              <Input value={moveData.reason} onChange={e => setMoveData({...moveData, reason: e.target.value})} placeholder={isMoveOpen === "IN" ? "Ex: Compra NF 1234" : "Ex: Troca da peça X"} />
            </div>

            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setIsMoveOpen(null)}>Cancelar</Button>
              <Button type="submit" disabled={createMovement.isPending}>
                Registrar {isMoveOpen === "IN" ? "Entrada" : "Saída"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={!!fix} onOpenChange={(op) => !op && closeFix()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{fix?.kind === "reverse" ? "Estornar movimentação" : "Ajustar contagem"}</DialogTitle>
            <DialogDescription>
              {fix?.kind === "reverse"
                ? `${fix.label}. O registro original continua no histórico e o saldo é corrigido.`
                : `O sistema mostra ${item.currentQuantity} ${item.unit}. Informe o que há na prateleira e a diferença fica registrada.`}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleFix} className="space-y-4 pt-2">
            {fix?.kind === "count" && (
              <div className="grid gap-2">
                <Label htmlFor="fix-counted">Quantidade contada ({item.unit}) *</Label>
                <Input id="fix-counted" type="number" step="0.01" min="0" required value={fixData.counted} onChange={e => setFixData({ ...fixData, counted: e.target.value })} />
              </div>
            )}
            <div className="grid gap-2">
              <Label htmlFor="fix-reason">Motivo {fix?.kind === "reverse" ? "*" : "(opcional)"}</Label>
              <Input id="fix-reason" required={fix?.kind === "reverse"} value={fixData.reason} onChange={e => setFixData({ ...fixData, reason: e.target.value })}
                placeholder={fix?.kind === "reverse" ? "Ex: quantidade digitada errada" : "Ex: inventário de dezembro"} />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={closeFix}>Cancelar</Button>
              <Button type="submit" disabled={adjustCount.isPending || reverseMovement.isPending}>
                {(adjustCount.isPending || reverseMovement.isPending) && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {fix?.kind === "reverse" ? "Estornar" : "Ajustar"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={isEditOpen} onOpenChange={setIsEditOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Editar Material</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleEdit} className="space-y-4 pt-4">
            <div className="grid gap-2">
              <Label>Nome do Material *</Label>
              <Input value={editData.name} onChange={e => setEditData({...editData, name: e.target.value})} required />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="grid gap-2">
                <Label>Código / SKU</Label>
                <Input value={editData.sku} onChange={e => setEditData({...editData, sku: e.target.value})} />
              </div>
              <div className="grid gap-2">
                <Label>Unidade de Medida *</Label>
                <Input value={editData.unit} onChange={e => setEditData({...editData, unit: e.target.value})} required />
              </div>
            </div>
            <div className="grid gap-2">
              <Label>Localização (Corredor, Prateleira)</Label>
              <Input value={editData.location} onChange={e => setEditData({...editData, location: e.target.value})} />
            </div>
            <div className="grid gap-2">
              <Label>Estoque Mínimo (Opcional)</Label>
              <Input type="number" step="0.01" value={editData.minQuantity} onChange={e => setEditData({...editData, minQuantity: e.target.value})} placeholder="Deixe em branco para ignorar" />
            </div>
            <div className="flex justify-end gap-2 mt-4">
              <Button type="button" variant="outline" onClick={() => setIsEditOpen(false)}>Cancelar</Button>
              <Button type="submit" disabled={!editData.name.trim() || upsertItem.isPending}>
                {upsertItem.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {upsertItem.isPending ? "Salvando..." : "Salvar"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
