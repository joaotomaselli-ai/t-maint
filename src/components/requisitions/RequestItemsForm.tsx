import { useId, useState, type ReactNode } from "react";
import { Loader2, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useStockForOs } from "@/hooks/use-parts";
import { parseDecimal } from "@/lib/parts";
import type { RequestedItem } from "@/lib/requisitions";

type Row = { key: number; name: string; quantity: string; unit: string };
const emptyRow = (key: number): Row => ({ key, name: "", quantity: "1", unit: "Un" });

/** Lista de peças do pedido. Nome igual ao de um material do estoque já liga a compra a ele. */
export function RequestItemsForm({ isSaving, onCancel, onSubmit, children }: {
  isSaving: boolean;
  onCancel: () => void;
  onSubmit: (items: RequestedItem[], notes: string) => void;
  children?: ReactNode;
}) {
  const id = useId();
  const { stock } = useStockForOs(true);
  const [rows, setRows] = useState<Row[]>([emptyRow(0)]);
  const [notes, setNotes] = useState("");

  const findStock = (name: string) => stock.find((s) => s.name.trim().toLowerCase() === name.trim().toLowerCase());
  const change = (key: number, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const submit = () => {
    const filled = rows.filter((r) => r.name.trim());
    if (filled.length === 0) return void toast.error("Informe ao menos uma peça.");
    const items: RequestedItem[] = [];
    for (const r of filled) {
      const quantity = parseDecimal(r.quantity);
      if (!quantity) return void toast.error(`Informe a quantidade de "${r.name.trim()}".`);
      const item = findStock(r.name);
      items.push({ itemId: item?.id ?? null, name: item?.name ?? r.name.trim(), unit: item?.unit ?? r.unit.trim(), quantity });
    }
    onSubmit(items, notes.trim());
  };

  return (
    <div className="grid gap-4">
      <datalist id={`${id}-stock`}>
        {stock.map((s) => <option key={s.id} value={s.name} />)}
      </datalist>

      <ul className="grid gap-3">
        {rows.map((r, i) => {
          const item = findStock(r.name);
          return (
            <li key={r.key} className="grid grid-cols-[1fr_1fr_auto] gap-2 sm:grid-cols-[1fr_5.5rem_5.5rem_auto]">
              <div className="col-span-3 grid gap-1 sm:col-span-1">
                <Label htmlFor={`${id}-name-${r.key}`} className={i > 0 ? "text-xs sm:sr-only" : "text-xs"}>Peça *</Label>
                <Input id={`${id}-name-${r.key}`} list={`${id}-stock`} value={r.name} onChange={(e) => change(r.key, { name: e.target.value })} placeholder="Ex: Rolamento 6205" className="bg-background" />
                {item && (
                  <p className="text-xs text-muted-foreground">
                    Material do estoque · saldo {item.currentQuantity.toLocaleString("pt-BR")} {item.unit}
                  </p>
                )}
              </div>
              <div className="grid content-start gap-1">
                <Label htmlFor={`${id}-qty-${r.key}`} className={i > 0 ? "text-xs sm:sr-only" : "text-xs"}>Quantidade *</Label>
                <Input id={`${id}-qty-${r.key}`} inputMode="decimal" value={r.quantity} onChange={(e) => change(r.key, { quantity: e.target.value })} className="bg-background" />
              </div>
              <div className="grid content-start gap-1">
                <Label htmlFor={`${id}-unit-${r.key}`} className={i > 0 ? "text-xs sm:sr-only" : "text-xs"}>Unidade</Label>
                <Input id={`${id}-unit-${r.key}`} value={item?.unit ?? r.unit} disabled={!!item} onChange={(e) => change(r.key, { unit: e.target.value })} className="bg-background" />
              </div>
              <div className="grid content-start gap-1">
                {/* Espaço do rótulo, para alinhar o botão ao campo. */}
                <span aria-hidden="true" className={i > 0 ? "h-4 sm:hidden" : "h-4"} />
                <Button type="button" variant="ghost" size="icon" aria-label={`Remover peça ${i + 1}`} disabled={rows.length === 1} onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}>
                  <X className="h-4 w-4" />
                </Button>
              </div>
            </li>
          );
        })}
      </ul>

      <Button type="button" variant="outline" size="sm" className="w-fit" disabled={rows.length >= 50} onClick={() => setRows((rs) => [...rs, emptyRow(Math.max(...rs.map((r) => r.key)) + 1)])}>
        <Plus className="mr-1.5 h-4 w-4" /> Mais uma peça
      </Button>

      {children}

      <div className="grid gap-1">
        <Label htmlFor={`${id}-notes`} className="text-xs">Observação para quem compra (opcional)</Label>
        <Textarea id={`${id}-notes`} rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} className="bg-background" />
      </div>

      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onCancel}>Desistir</Button>
        <Button type="button" size="sm" disabled={isSaving} onClick={submit}>
          {isSaving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Enviar pedido
        </Button>
      </div>
    </div>
  );
}
