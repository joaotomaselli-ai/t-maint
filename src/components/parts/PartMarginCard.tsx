import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { usePartMargin } from "@/hooks/use-parts";
import { parseDecimal } from "@/lib/parts";

/** Margem padrão das peças. Vale para os próximos lançamentos; os já feitos não mudam. */
export function PartMarginCard() {
  const { marginPct, isLoading, saveMargin } = usePartMargin();
  const [text, setText] = useState("");
  useEffect(() => setText(String(marginPct).replace(".", ",")), [marginPct]);

  const save = () => {
    const pct = parseDecimal(text);
    if (pct == null || pct > 1000) return void toast.error("Informe uma margem entre 0 e 1000.");
    saveMargin.mutate(pct, {
      onSuccess: () => toast.success("Margem salva"),
      onError: (e: any) => toast.error(e?.message ?? "Não foi possível salvar a margem."),
    });
  };

  return (
    <Card>
      <CardHeader><CardTitle>Preço das peças</CardTitle></CardHeader>
      <CardContent className="grid gap-2">
        <Label htmlFor="part-margin">Margem padrão sobre o custo (%)</Label>
        <div className="flex gap-2">
          <Input id="part-margin" className="w-32" inputMode="decimal" value={text} disabled={isLoading} onChange={(e) => setText(e.target.value)} />
          <Button type="button" variant="outline" disabled={isLoading || saveMargin.isPending} onClick={save}>
            {saveMargin.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Salvar margem
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          O preço de cada peça nasce com o custo mais esta margem, e você pode mudar em cada OS. Peças já lançadas não mudam.
        </p>
      </CardContent>
    </Card>
  );
}
