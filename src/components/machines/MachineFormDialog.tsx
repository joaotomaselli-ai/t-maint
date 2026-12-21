import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/hooks/use-access";
import { useMachines } from "@/hooks/use-machines";
import type { Client } from "@/lib/api";
import {
  CRITICALITY_LABEL,
  machineErrorMessage,
  type Machine,
  type MachineCriticality,
  type MachineInput,
  type MachineStatus,
} from "@/lib/machines";

type Mode = "full" | "quick";

interface MachineFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  clients: Client[];
  /** Máquina a editar. Sem ela, cria uma nova. */
  machine?: Machine | null;
  /** Cliente já escolhido (ex.: vindo do formulário da OS). */
  defaultClientId?: string;
  /** "quick" mostra só os campos obrigatórios, para o técnico cadastrar em campo. */
  mode?: Mode;
  onSaved?: (m: Machine) => void;
}

type FormState = {
  clientId: string;
  tag: string;
  manufacturer: string;
  model: string;
  serialNumber: string;
  year: string;
  sector: string;
  criticality: MachineCriticality | "";
  notes: string;
  status: MachineStatus;
};

const toForm = (m?: Machine | null, clientId = ""): FormState => ({
  clientId: m?.clientId ?? clientId,
  tag: m?.tag ?? "",
  manufacturer: m?.manufacturer ?? "",
  model: m?.model ?? "",
  serialNumber: m?.serialNumber ?? "",
  year: m?.year ? String(m.year) : "",
  sector: m?.sector ?? "",
  criticality: m?.criticality ?? "",
  notes: m?.notes ?? "",
  status: m?.status ?? "ativa",
});

export function MachineFormDialog({
  open,
  onOpenChange,
  clients,
  machine,
  defaultClientId,
  mode = "full",
  onSaved,
}: MachineFormDialogProps) {
  const { isAdmin, isMaster } = useAccess();
  const canReview = isAdmin || isMaster;
  const { create, update } = useMachines();
  const [form, setForm] = useState<FormState>(() => toForm(machine, defaultClientId));
  const saving = create.isPending || update.isPending;
  const isEdit = Boolean(machine);
  const quick = mode === "quick" && !isEdit;

  useEffect(() => {
    if (open) setForm(toForm(machine, defaultClientId));
  }, [open, machine, defaultClientId]);

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((f) => ({ ...f, [key]: value }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.clientId) return toast.error("Selecione o cliente");
    if (!form.tag.trim()) return toast.error("Informe a identificação da máquina");
    if (!form.manufacturer.trim()) return toast.error("Informe o fabricante");
    if (!form.model.trim()) return toast.error("Informe o modelo");
    const year = form.year ? Number(form.year) : null;
    if (year !== null && (!Number.isInteger(year) || year < 1900 || year > 2100)) {
      return toast.error("Ano inválido");
    }

    const data: MachineInput = {
      clientId: form.clientId,
      tag: form.tag,
      manufacturer: form.manufacturer,
      model: form.model,
      serialNumber: form.serialNumber,
      year,
      sector: form.sector,
      criticality: form.criticality || null,
      notes: form.notes,
      status: form.status,
    };

    try {
      let saved: Machine;
      if (machine) {
        // Quem revisa (admin) ao salvar tira a marca "a revisar"; o técnico mantém como está.
        saved = await update.mutateAsync({ id: machine.id, data: canReview ? { ...data, needsReview: false } : data });
        toast.success("Máquina atualizada");
      } else {
        // Cadastrada pelo técnico em campo: entra como "a revisar" para o admin completar.
        saved = await create.mutateAsync({ ...data, needsReview: !canReview });
        toast.success("Máquina cadastrada");
      }
      onSaved?.(saved);
      onOpenChange(false);
    } catch (err) {
      toast.error(machineErrorMessage(err));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{isEdit ? "Editar máquina" : "Nova máquina"}</DialogTitle>
          <DialogDescription>
            {quick
              ? "Só o essencial. O restante pode ser completado depois na tela Máquinas."
              : "Campos com * são obrigatórios."}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={submit} className="grid gap-4">
          <div className="grid gap-2">
            <Label htmlFor="machine-client">Cliente *</Label>
            <Select value={form.clientId} onValueChange={(v) => set("clientId", v)} disabled={quick && Boolean(defaultClientId)}>
              <SelectTrigger id="machine-client">
                <SelectValue placeholder="Selecione" />
              </SelectTrigger>
              <SelectContent>
                {clients.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="grid gap-2">
            <Label htmlFor="machine-tag">Identificação *</Label>
            <Input
              id="machine-tag"
              value={form.tag}
              onChange={(e) => set("tag", e.target.value)}
              placeholder="Ex: CUV02, TORNO 3"
              autoComplete="off"
            />
            <p className="text-xs text-muted-foreground">A etiqueta ou apelido que a fábrica usa para a máquina.</p>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-2">
              <Label htmlFor="machine-manufacturer">Fabricante *</Label>
              <Input
                id="machine-manufacturer"
                value={form.manufacturer}
                onChange={(e) => set("manufacturer", e.target.value)}
                placeholder="Ex: Okuma, Romi"
                autoComplete="off"
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="machine-model">Modelo *</Label>
              <Input
                id="machine-model"
                value={form.model}
                onChange={(e) => set("model", e.target.value)}
                placeholder="Ex: Genus M560V"
                autoComplete="off"
              />
            </div>
          </div>

          {!quick && (
            <>
              <div className="grid gap-4 sm:grid-cols-[1fr_120px]">
                <div className="grid gap-2">
                  <Label htmlFor="machine-serial">Nº de série</Label>
                  <Input
                    id="machine-serial"
                    value={form.serialNumber}
                    onChange={(e) => set("serialNumber", e.target.value)}
                    autoComplete="off"
                  />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="machine-year">Ano</Label>
                  <Input
                    id="machine-year"
                    type="number"
                    inputMode="numeric"
                    min={1900}
                    max={2100}
                    value={form.year}
                    onChange={(e) => set("year", e.target.value)}
                  />
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="grid gap-2">
                  <Label htmlFor="machine-sector">Setor / linha</Label>
                  <Input
                    id="machine-sector"
                    value={form.sector}
                    onChange={(e) => set("sector", e.target.value)}
                    placeholder="Ex: Usinagem"
                    autoComplete="off"
                  />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="machine-criticality">Criticidade</Label>
                  <Select
                    value={form.criticality || "none"}
                    onValueChange={(v) => set("criticality", v === "none" ? "" : (v as MachineCriticality))}
                  >
                    <SelectTrigger id="machine-criticality">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">Não definida</SelectItem>
                      {(Object.keys(CRITICALITY_LABEL) as MachineCriticality[]).map((k) => (
                        <SelectItem key={k} value={k}>
                          {CRITICALITY_LABEL[k]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="grid gap-2">
                <Label htmlFor="machine-notes">Observações</Label>
                <Textarea
                  id="machine-notes"
                  value={form.notes}
                  onChange={(e) => set("notes", e.target.value)}
                  rows={3}
                  placeholder="Ex: comando Fanuc 0i-MF, acesso pela lateral"
                />
              </div>

              {isEdit && (
                <div className="grid gap-2">
                  <Label htmlFor="machine-status">Situação</Label>
                  <Select value={form.status} onValueChange={(v) => set("status", v as MachineStatus)}>
                    <SelectTrigger id="machine-status">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ativa">Ativa</SelectItem>
                      <SelectItem value="desativada">Desativada (some da lista da OS)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              )}
            </>
          )}

          <DialogFooter className="gap-2 sm:gap-0">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
              Cancelar
            </Button>
            <Button type="submit" disabled={saving}>
              {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {isEdit ? "Salvar" : "Cadastrar máquina"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
