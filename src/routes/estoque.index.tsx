import { createFileRoute, useNavigate, Link } from "@tanstack/react-router";
import { useState } from "react";
import { useInventory } from "@/hooks/use-data";
import { useAccess } from "@/hooks/use-access";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Plus, Package, AlertTriangle, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { QRCodeSVG } from "qrcode.react";

export const Route = createFileRoute("/estoque/")({
  component: EstoquePage,
});

function EstoquePage() {
  const { planType, isTechnician } = useAccess();
  const { items: allItems, isLoading, upsertItem, createMovement } = useInventory();
  const [showArchived, setShowArchived] = useState(false);
  const archivedCount = allItems.filter(i => i.archivedAt).length;
  const items = allItems.filter(i => !!i.archivedAt === showArchived);
  const toCheck = allItems.filter(i => !i.archivedAt && i.currentQuantity < 0).length;
  const navigate = useNavigate();
  
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [newItem, setNewItem] = useState({ name: "", sku: "", minQuantity: "", unit: "Un", location: "", initialQuantity: "", initialCost: "" });
  const [isSaving, setIsSaving] = useState(false);
  

  if (planType === "basic") {
    return (
      <div className="flex flex-col items-center justify-center py-24 text-center">
        <Package className="h-16 w-16 text-muted-foreground/30 mb-4" />
        <h2 className="text-xl font-semibold">Acesso Restrito</h2>
        <p className="text-muted-foreground mt-2 max-w-md">O módulo de Estoque é exclusivo para planos Pro, Elite e Elite Pro.</p>
      </div>
    );
  }

  

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newItem.name.trim()) return;
    
    setIsSaving(true);
    try {
      const initQty = Number(newItem.initialQuantity) || 0;
      const initCost = Number(newItem.initialCost) || 0;

      const data = await upsertItem.mutateAsync({
        name: newItem.name,
        sku: newItem.sku || null,
        unit: newItem.unit,
        location: newItem.location || null,
        minQuantity: newItem.minQuantity ? Number(newItem.minQuantity) : null,
        qrCodeValue: `EST-${Date.now()}`,
      });

      const url = `${window.location.origin}/estoque/${data.id}`;
      await upsertItem.mutateAsync({ 
        id: data.id, 
        qrCodeValue: url,
      });
      
      if (initQty > 0) {
        await createMovement.mutateAsync({
          itemId: data.id,
          type: "IN",
          quantity: initQty,
          unitCost: initCost,
          reason: "Estoque Inicial",
          activityId: null,
        });
      }
      
      toast.success("Item criado!");
      setIsAddOpen(false);
      setNewItem({ name: "", sku: "", minQuantity: "", unit: "Un", location: "", initialQuantity: "", initialCost: "" });
    } catch (err: any) {
      if (err?.code === "23505") {
        toast.error("Já existe um material com este nome.");
      } else {
        toast.error(err.message || "Erro ao criar item");
      }
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <header className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight sm:text-[28px]">Estoque</h1>
          <p className="mt-1 text-sm text-muted-foreground">Gerencie seus materiais, rastreabilidade e histórico de compras.</p>
        </div>
        {!isTechnician && (
          <Button onClick={() => setIsAddOpen(true)} className="gap-2 shrink-0">
            <Plus className="h-4 w-4" />
            Novo Material
          </Button>
        )}
      </header>

      {toCheck > 0 && !showArchived && (
        <div className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
          <AlertTriangle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
          <p>
            <strong className="font-semibold">Conferir estoque:</strong> {toCheck === 1 ? "1 material está" : `${toCheck} materiais estão`} com saldo negativo.
            Conte a prateleira e use “Ajustar contagem” no material.
          </p>
        </div>
      )}

      {(archivedCount > 0 || showArchived) && (
        <Button variant="ghost" size="sm" onClick={() => setShowArchived(v => !v)}>
          {showArchived ? "Voltar aos materiais ativos" : `Ver arquivados (${archivedCount})`}
        </Button>
      )}

      {isLoading ? (
        <div className="animate-pulse space-y-4">
          <div className="h-32 bg-slate-100 rounded-lg border"></div>
          <div className="h-32 bg-slate-100 rounded-lg border"></div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {items.length === 0 && (
            <p className="text-muted-foreground py-8 text-center col-span-full">{showArchived ? "Nenhum material arquivado." : "Nenhum material cadastrado."}</p>
          )}
          {items.map(item => {
            const isNegative = item.currentQuantity < 0;
            const isLow = isNegative || item.minQuantity != null && item.currentQuantity <= item.minQuantity;
            return (
              <Link key={item.id} to="/estoque/$itemId" params={{ itemId: item.id }} className="block focus:outline-none">
                <Card className="cursor-pointer hover:border-primary/50 transition-colors h-full">
                <CardContent className="p-6">
                  <div className="flex justify-between items-start gap-4">
                    <div className="space-y-1 flex-1">
                      <div className="flex items-center gap-2">
                        <h3 className="font-semibold text-lg">{item.name}</h3>
                        {isLow && <AlertTriangle className="h-4 w-4 text-destructive"  />}
                      </div>
                      <p className="text-sm text-muted-foreground">{item.sku ? `SKU: ${item.sku}` : "Sem código"}</p>
                      <p className="text-sm text-muted-foreground">Local: {item.location || "Não informado"}</p>
                      {isNegative && <p className="text-xs font-medium text-destructive">Conferir estoque</p>}
                    </div>
                    {item.qrCodeValue && (
                      <div className="p-1 bg-white border rounded shrink-0">
                        <QRCodeSVG value={item.qrCodeValue} size={48} />
                      </div>
                    )}
                  </div>
                  <div className="mt-4 pt-4 border-t flex justify-between items-center">
                    <div>
                      <p className="text-sm text-muted-foreground">Quantidade</p>
                      <p className="font-medium text-lg" style={{ color: isLow ? "var(--destructive)" : "inherit" }}>
                        {item.currentQuantity} <span className="text-sm font-normal text-muted-foreground">{item.unit}</span>
                      </p>
                    </div>
                    {!isTechnician && (
                      <div className="text-right">
                        <p className="text-sm text-muted-foreground">Custo Médio</p>
                        <p className="font-medium">
                          {item.averageCost > 0 ? new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(item.averageCost) : "-"}
                        </p>
                      </div>
                    )}
                  </div>
                </CardContent>
              </Card>
            </Link>
            );
          })}
        </div>
      )}

      <Dialog open={isAddOpen} onOpenChange={setIsAddOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Cadastrar Material</DialogTitle>
            <DialogDescription>Adicione um novo item ao controle de estoque.</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreate} className="space-y-4 pt-4">
            <div className="grid gap-2">
              <Label>Nome do Material *</Label>
              <Input value={newItem.name} onChange={e => setNewItem({...newItem, name: e.target.value})} required />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="grid gap-2">
                <Label>Código / SKU</Label>
                <Input value={newItem.sku} onChange={e => setNewItem({...newItem, sku: e.target.value})} />
              </div>
              <div className="grid gap-2">
                <Label>Unidade de Medida *</Label>
                <Input value={newItem.unit} onChange={e => setNewItem({...newItem, unit: e.target.value})} required />
              </div>
            </div>
            <div className="grid gap-2">
              <Label>Localização (Corredor, Prateleira)</Label>
              <Input value={newItem.location} onChange={e => setNewItem({...newItem, location: e.target.value})} />
            </div>
            <div className="grid gap-2">
              <Label>Estoque Mínimo (Opcional)</Label>
              <Input type="number" step="0.01" value={newItem.minQuantity} onChange={e => setNewItem({...newItem, minQuantity: e.target.value})} placeholder="Deixe em branco para ignorar" />
            </div>
            
            <div className="grid grid-cols-2 gap-4 mt-2 border-t pt-4">
              <div className="grid gap-2">
                <Label>Quantidade Inicial (Opcional)</Label>
                <Input type="number" step="0.01" min="0" value={newItem.initialQuantity} onChange={e => setNewItem({...newItem, initialQuantity: e.target.value})} placeholder="0" />
              </div>
              <div className="grid gap-2">
                <Label>Custo Unit. Inicial (R$)</Label>
                <Input type="number" step="0.01" min="0" value={newItem.initialCost} onChange={e => setNewItem({...newItem, initialCost: e.target.value})} placeholder="0.00" disabled={!newItem.initialQuantity} />
              </div>
            </div>

            <div className="flex justify-end gap-2 mt-4">
              <Button type="button" variant="outline" onClick={() => setIsAddOpen(false)}>Cancelar</Button>
              <Button type="submit" disabled={!newItem.name.trim() || isSaving}>
                {isSaving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {isSaving ? "Salvando..." : "Salvar"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
