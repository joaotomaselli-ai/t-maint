import { useState } from "react";
import { AlertTriangle, FileText, Loader2, Package, Plus, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useMoney } from "@/hooks/use-money-visibility";
import { useAuthorName, useCanSeePartValues, usePartMargin, useReportParts, useStockForOs } from "@/hooks/use-parts";
import { getAttachmentUrl } from "@/lib/api";
import {
  PART_SOURCE_LABEL, isMissingPrice, parseDecimal, partsTotals, suggestedPrice,
  type PartSource, type PartValues, type ReportPart, type StockOption,
} from "@/lib/parts";

const fmtQty = (n: number) => n.toLocaleString("pt-BR", { maximumFractionDigits: 3 });
const fmtInput = (n: number | null) => (n == null ? "" : String(n).replace(".", ","));

/** Peças da OS. Cada lançamento é gravado na hora, e a peça do estoque dá baixa sozinha. */
export function ReportPartsSection({ activityId }: { activityId: string }) {
  const canSeeValues = useCanSeePartValues();
  const money = useMoney();
  const { parts, isLoading, error, addPart, reversePart, setValues } = useReportParts(activityId);
  const { stock } = useStockForOs(true);
  const [adding, setAdding] = useState(false);

  const totals = partsTotals(parts);
  const balance = new Map(stock.map((s) => [s.id, s.currentQuantity]));

  return (
    <section className="grid gap-3 rounded-lg border p-4" aria-labelledby="os-parts-title">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 id="os-parts-title" className="flex items-center gap-2 text-sm font-semibold">
            <Package aria-hidden="true" className="h-4 w-4 text-muted-foreground" /> Peças usadas
          </h3>
          <p className="text-xs text-muted-foreground">Gravadas na hora. A peça do estoque já sai do saldo.</p>
        </div>
        {!adding && (
          <Button type="button" size="sm" variant="outline" onClick={() => setAdding(true)}>
            <Plus className="mr-1.5 h-4 w-4" /> Lançar peça
          </Button>
        )}
      </div>

      {adding && (
        <AddPartForm
          stock={stock}
          isSaving={addPart.isPending}
          onCancel={() => setAdding(false)}
          onSubmit={(part, warning) =>
            addPart.mutate(part, {
              onSuccess: () => {
                setAdding(false);
                if (warning) toast.warning(warning);
                else toast.success("Peça lançada");
              },
              onError: (e: any) => toast.error(e?.message ?? "Não foi possível lançar a peça."),
            })
          }
        />
      )}

      {isLoading ? (
        <p className="text-sm text-muted-foreground">Carregando peças...</p>
      ) : error ? (
        <p className="text-sm text-destructive">Não foi possível carregar as peças desta OS.</p>
      ) : parts.length === 0 ? (
        !adding && <p className="text-sm text-muted-foreground">Nenhuma peça lançada nesta OS.</p>
      ) : (
        <ul className="divide-y">
          {parts.map((p) => (
            <PartRow
              key={p.id}
              part={p}
              canSeeValues={canSeeValues}
              checkStock={canSeeValues && !p.reversedAt && !!p.itemId && (balance.get(p.itemId) ?? 0) < 0}
              isSaving={reversePart.isPending || setValues.isPending}
              onReverse={(reason, done) =>
                reversePart.mutate({ partId: p.id, reason }, {
                  onSuccess: () => {
                    toast.success(p.source === "estoque" ? "Peça cancelada e devolvida ao estoque" : "Peça cancelada");
                    done();
                  },
                  onError: (e: any) => toast.error(e?.message ?? "Não foi possível cancelar a peça."),
                })
              }
              onSaveValues={(values, done) =>
                setValues.mutate({ partId: p.id, values }, {
                  onSuccess: () => {
                    toast.success("Valores salvos");
                    done();
                  },
                  onError: (e: any) => toast.error(e?.message ?? "Não foi possível salvar os valores."),
                })
              }
            />
          ))}
        </ul>
      )}

      {canSeeValues && parts.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-6 gap-y-1 border-t pt-3 text-sm">
          <span className="text-muted-foreground">Custo <strong className="font-semibold text-foreground">{money(totals.cost)}</strong></span>
          <span className="text-muted-foreground">Preço ao cliente <strong className="font-semibold text-foreground">{money(totals.price)}</strong></span>
          {totals.missingPrice > 0 && (
            <span className="inline-flex items-center gap-1 font-medium text-warning">
              <AlertTriangle aria-hidden="true" className="h-3.5 w-3.5" />
              {totals.missingPrice === 1 ? "Falta preço em 1 peça" : `Falta preço em ${totals.missingPrice} peças`}
            </span>
          )}
        </div>
      )}
    </section>
  );
}

type NewPart = Parameters<ReturnType<typeof useReportParts>["addPart"]["mutate"]>[0];

function AddPartForm({ stock, isSaving, onCancel, onSubmit }: {
  stock: StockOption[];
  isSaving: boolean;
  onCancel: () => void;
  onSubmit: (part: NewPart, warning: string | null) => void;
}) {
  const [source, setSource] = useState<PartSource>(stock.length > 0 ? "estoque" : "compra");
  const [itemId, setItemId] = useState("");
  const [name, setName] = useState("");
  const [unit, setUnit] = useState("Un");
  const [quantity, setQuantity] = useState("1");
  const [supplier, setSupplier] = useState("");
  const [value, setValue] = useState("");
  const [receipt, setReceipt] = useState<File | null>(null);

  const item = stock.find((s) => s.id === itemId);
  const qty = parseDecimal(quantity);
  const shortage = source === "estoque" && item && qty != null && qty > item.currentQuantity;

  const submit = () => {
    if (!qty) return void toast.error("Informe uma quantidade maior que zero.");
    if (source === "estoque" && !item) return void toast.error("Escolha o material do estoque.");
    if (source !== "estoque" && !name.trim()) return void toast.error("Informe o nome da peça.");
    const amount = parseDecimal(value);
    if (value.trim() && amount == null) return void toast.error("Valor inválido. Use o formato 12,50.");
    onSubmit(
      source === "estoque"
        ? { source, quantity: qty, itemId }
        : {
            source, quantity: qty, name: name.trim(), unit: unit.trim(),
            supplier: source === "compra" ? supplier.trim() : undefined,
            unitCost: source === "compra" ? amount : null,
            clientUnitValue: source === "cliente" ? amount : null,
            receipt: source === "compra" ? receipt : null,
          },
      shortage ? "Peça lançada. O saldo ficou negativo e o material foi marcado para conferência." : null,
    );
  };

  return (
    <div className="grid gap-4 rounded-md border bg-muted/30 p-3">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="grid gap-2">
          <Label htmlFor="part-source">De onde veio</Label>
          <Select value={source} onValueChange={(v) => { setSource(v as PartSource); setValue(""); }}>
            <SelectTrigger id="part-source" className="bg-background"><SelectValue /></SelectTrigger>
            <SelectContent>
              {(Object.keys(PART_SOURCE_LABEL) as PartSource[]).map((s) => (
                <SelectItem key={s} value={s}>{PART_SOURCE_LABEL[s]}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {source === "estoque" ? (
          <div className="grid gap-2">
            <Label htmlFor="part-item">Material *</Label>
            <Select value={itemId} onValueChange={setItemId} disabled={stock.length === 0}>
              <SelectTrigger id="part-item" className="bg-background">
                <SelectValue placeholder={stock.length === 0 ? "Nenhum material no estoque" : "Escolha o material"} />
              </SelectTrigger>
              <SelectContent>
                {stock.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.name}{s.sku ? ` (${s.sku})` : ""} · {fmtQty(s.currentQuantity)} {s.unit}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ) : (
          <div className="grid gap-2">
            <Label htmlFor="part-name">Peça *</Label>
            <Input id="part-name" className="bg-background" value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex: Rolamento 6205" />
          </div>
        )}

        <div className="grid grid-cols-2 gap-4">
          <div className="grid gap-2">
            <Label htmlFor="part-qty">Quantidade *</Label>
            <Input id="part-qty" className="bg-background" inputMode="decimal" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="part-unit">Unidade</Label>
            <Input id="part-unit" className="bg-background" value={source === "estoque" ? (item?.unit ?? "") : unit} disabled={source === "estoque"} onChange={(e) => setUnit(e.target.value)} />
          </div>
        </div>

        {source !== "estoque" && (
          <div className="grid gap-2">
            <Label htmlFor="part-value">
              {source === "compra" ? "Quanto pagou por unidade (opcional)" : "Valor por unidade, se souber (opcional)"}
            </Label>
            <Input id="part-value" className="bg-background" inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} placeholder="0,00" />
          </div>
        )}

        {source === "compra" && (
          <>
            <div className="grid gap-2">
              <Label htmlFor="part-supplier">Fornecedor (opcional)</Label>
              <Input id="part-supplier" className="bg-background" value={supplier} onChange={(e) => setSupplier(e.target.value)} />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="part-receipt">Nota ou recibo (opcional)</Label>
              <Input id="part-receipt" className="bg-background" type="file" accept="image/*,application/pdf" onChange={(e) => setReceipt(e.target.files?.[0] ?? null)} />
            </div>
          </>
        )}
      </div>

      {shortage && (
        <p className="flex items-start gap-1.5 text-sm text-warning">
          <AlertTriangle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
          O sistema mostra só {fmtQty(item.currentQuantity)} {item.unit}. Pode lançar assim mesmo: o material fica marcado para conferência.
        </p>
      )}

      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onCancel}>Desistir</Button>
        <Button type="button" size="sm" disabled={isSaving} onClick={submit}>
          {isSaving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Lançar
        </Button>
      </div>
    </div>
  );
}

function PartRow({ part: p, canSeeValues, checkStock, isSaving, onReverse, onSaveValues }: {
  part: ReportPart;
  canSeeValues: boolean;
  checkStock: boolean;
  isSaving: boolean;
  onReverse: (reason: string, done: () => void) => void;
  onSaveValues: (values: PartValues, done: () => void) => void;
}) {
  const money = useMoney();
  const authorName = useAuthorName();
  const [mode, setMode] = useState<"view" | "reverse" | "values">("view");
  const [reason, setReason] = useState("");
  const close = () => setMode("view");

  const openReceipt = async () => {
    // A aba abre antes da consulta: depois dela, o navegador do celular bloqueia.
    const tab = window.open("", "_blank");
    try {
      const url = await getAttachmentUrl(p.receiptPath!);
      if (tab) tab.location.href = url;
    } catch {
      tab?.close();
      toast.error("Só quem enviou a nota ou a administração consegue abrir.");
    }
  };

  const v = p.values;
  const details = [
    PART_SOURCE_LABEL[p.source],
    p.supplier,
    `${new Date(p.createdAt).toLocaleDateString("pt-BR")} por ${authorName(p.createdBy)}`,
  ].filter(Boolean).join(" · ");

  return (
    <li className="py-3 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <p className={p.reversedAt ? "text-sm text-muted-foreground line-through" : "text-sm font-medium"}>
            <span className="font-mono">{fmtQty(p.quantity)} {p.unit}</span> {p.name}
          </p>
          <p className="text-xs text-muted-foreground">{details}</p>
          {p.notes && <p className="text-xs text-muted-foreground">{p.notes}</p>}
          {p.reversedAt && <p className="text-xs text-muted-foreground">Cancelada: {p.reverseReason}</p>}
          {checkStock && <p className="text-xs font-medium text-warning">Conferir estoque: saldo negativo</p>}
        </div>

        {canSeeValues && v && !p.reversedAt && (
          <div className="text-xs text-muted-foreground sm:text-right">
            {p.source === "cliente" ? (
              <p>{v.clientUnitValue != null ? `Cliente pagou ${money(v.clientUnitValue)}/un` : "Sem valor informado"}</p>
            ) : (
              <>
                <p>Custo {v.unitCost != null ? `${money(v.unitCost)}/un` : "não informado"}</p>
                {isMissingPrice(p)
                  ? <p className="font-medium text-warning">Falta preço</p>
                  : <p>Preço <strong className="font-semibold text-foreground">{money(v.unitPrice ?? 0)}/un</strong></p>}
              </>
            )}
          </div>
        )}
      </div>

      {mode === "view" && !p.reversedAt && (
        <div className="mt-1 flex flex-wrap gap-1">
          {p.receiptPath && (
            <Button type="button" variant="ghost" size="sm" className="h-8 px-2 text-xs" onClick={openReceipt}>
              <FileText className="mr-1 h-3.5 w-3.5" /> Ver nota
            </Button>
          )}
          {canSeeValues && v && (
            <Button type="button" variant="ghost" size="sm" className="h-8 px-2 text-xs" onClick={() => setMode("values")}>
              {isMissingPrice(p) ? "Definir preço" : "Alterar valores"}
            </Button>
          )}
          <Button type="button" variant="ghost" size="sm" className="h-8 px-2 text-xs text-muted-foreground" onClick={() => setMode("reverse")}>
            <Undo2 className="mr-1 h-3.5 w-3.5" /> Cancelar peça
          </Button>
        </div>
      )}

      {mode === "reverse" && (
        <div className="mt-2 flex flex-wrap items-end gap-2">
          <div className="grid min-w-48 flex-1 gap-1">
            <Label htmlFor={`reverse-${p.id}`} className="text-xs">Por que cancelar? *</Label>
            <Input id={`reverse-${p.id}`} autoFocus value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ex: lançada por engano" />
          </div>
          <Button type="button" variant="outline" size="sm" onClick={close}>Voltar</Button>
          <Button type="button" variant="destructive" size="sm" disabled={!reason.trim() || isSaving} onClick={() => onReverse(reason, close)}>
            Cancelar peça
          </Button>
        </div>
      )}

      {mode === "values" && v && (
        <PartValuesForm source={p.source} values={v} isSaving={isSaving} onCancel={close} onSave={(values) => onSaveValues(values, close)} />
      )}
    </li>
  );
}

function PartValuesForm({ source, values, isSaving, onCancel, onSave }: {
  source: PartSource;
  values: PartValues;
  isSaving: boolean;
  onCancel: () => void;
  onSave: (v: PartValues) => void;
}) {
  const { marginPct } = usePartMargin();
  const [cost, setCost] = useState(fmtInput(values.unitCost));
  const [price, setPrice] = useState(fmtInput(values.unitPrice));
  const [clientValue, setClientValue] = useState(fmtInput(values.clientUnitValue));

  const costNumber = parseDecimal(cost);
  const suggestion = costNumber ? suggestedPrice(costNumber, marginPct) : null;

  const save = () => {
    const fields = source === "cliente" ? [clientValue] : [cost, price];
    if (fields.some((f) => f.trim() && parseDecimal(f) == null)) return void toast.error("Valor inválido. Use o formato 12,50.");
    onSave({ unitCost: costNumber, unitPrice: parseDecimal(price), clientUnitValue: parseDecimal(clientValue) });
  };

  return (
    <div className="mt-2 grid gap-2">
      <div className="flex flex-wrap items-end gap-2">
        {source === "cliente" ? (
          <div className="grid gap-1">
            <Label htmlFor="value-client" className="text-xs">Cliente pagou por unidade (R$)</Label>
            <Input id="value-client" className="w-40" inputMode="decimal" value={clientValue} onChange={(e) => setClientValue(e.target.value)} />
          </div>
        ) : (
          <>
            <div className="grid gap-1">
              <Label htmlFor="value-cost" className="text-xs">Custo por unidade (R$)</Label>
              <Input id="value-cost" className="w-32" inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value)} />
            </div>
            <div className="grid gap-1">
              <Label htmlFor="value-price" className="text-xs">Preço por unidade (R$)</Label>
              <Input id="value-price" className="w-32" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />
            </div>
          </>
        )}
        <Button type="button" variant="outline" size="sm" onClick={onCancel}>Voltar</Button>
        <Button type="button" size="sm" disabled={isSaving} onClick={save}>Salvar</Button>
      </div>
      {source !== "cliente" && suggestion != null && parseDecimal(price) !== suggestion && (
        <button type="button" className="min-h-8 w-fit text-xs text-primary hover:underline" onClick={() => setPrice(fmtInput(suggestion))}>
          Usar custo + {fmtQty(marginPct)}%: R$ {suggestion.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}
        </button>
      )}
    </div>
  );
}
