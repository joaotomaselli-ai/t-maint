import { useMemo, useState } from "react";
import { Plus } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useMachines } from "@/hooks/use-machines";
import type { Client } from "@/lib/api";
import { machineLabel, type Machine } from "@/lib/machines";
import { MachineFormDialog } from "./MachineFormDialog";

const NONE = "__none__";
const NEW = "__new__";

interface MachinePickerProps {
  id?: string;
  clientId: string;
  clients: Client[];
  value: string | null | undefined;
  /** Recebe a máquina escolhida, ou null para "sem máquina". */
  onChange: (machine: Machine | null) => void;
}

/** Escolha da máquina na OS: só as do cliente, com atalho para cadastrar uma nova em campo. */
export function MachinePicker({ id, clientId, clients, value, onChange }: MachinePickerProps) {
  const { machines, isLoading } = useMachines();
  const [creating, setCreating] = useState(false);

  const options = useMemo(
    () =>
      machines
        // A máquina já ligada à OS aparece mesmo se tiver sido desativada depois.
        .filter((m) => m.clientId === clientId && (m.status === "ativa" || m.id === value))
        .sort((a, b) => a.tag.localeCompare(b.tag, "pt-BR", { numeric: true })),
    [machines, clientId, value],
  );

  const handleChange = (v: string) => {
    if (v === NEW) return setCreating(true);
    if (v === NONE) return onChange(null);
    onChange(machines.find((m) => m.id === v) ?? null);
  };

  const placeholder = !clientId ? "Escolha o cliente primeiro" : isLoading ? "Carregando…" : "Selecione a máquina";

  return (
    <>
      <Select value={value ?? (clientId ? NONE : "")} onValueChange={handleChange} disabled={!clientId}>
        <SelectTrigger id={id}>
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NONE}>Sem máquina (visita ou serviço geral)</SelectItem>
          {options.length > 0 && <SelectSeparator />}
          {options.map((m) => (
            <SelectItem key={m.id} value={m.id}>
              {machineLabel(m)}
              {m.status === "desativada" ? " (desativada)" : ""}
            </SelectItem>
          ))}
          <SelectSeparator />
          <SelectItem value={NEW} className="font-medium text-primary">
            <span className="inline-flex items-center gap-1.5">
              <Plus className="h-3.5 w-3.5" /> Nova máquina
            </span>
          </SelectItem>
        </SelectContent>
      </Select>

      <MachineFormDialog
        open={creating}
        onOpenChange={setCreating}
        clients={clients}
        defaultClientId={clientId}
        mode="quick"
        onSaved={(m) => onChange(m)}
      />
    </>
  );
}
