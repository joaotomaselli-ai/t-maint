import { useRef, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { useReactToPrint } from "react-to-print";
import { ExternalLink, Loader2, Printer, RefreshCw, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useAccess } from "@/hooks/use-access";
import { useMachines } from "@/hooks/use-machines";
import { machineErrorMessage, machinePublicUrl, type Machine } from "@/lib/machines";

interface MachineQRModalProps {
  isOpen: boolean;
  onClose: () => void;
  machine: Pick<Machine, "id" | "tag" | "manufacturer" | "model" | "publicToken">;
  clientName?: string;
}

export function MachineQRModal({ isOpen, onClose, machine, clientName }: MachineQRModalProps) {
  const labelRef = useRef<HTMLDivElement>(null);
  const { planType, isMaster, isAdmin, isClient } = useAccess();
  const isBasic = !isMaster && planType === "basic";
  const canRegenerate = (isAdmin || isMaster) && !isClient;
  const { regenerateToken } = useMachines();
  const [confirming, setConfirming] = useState(false);

  const url = machinePublicUrl(machine.publicToken);
  const detail = [machine.manufacturer, machine.model].filter(Boolean).join(" ");

  const print = useReactToPrint({
    contentRef: labelRef,
    documentTitle: `QR-${machine.tag.replace(/\s+/g, "_")}`,
    pageStyle: "@page { size: auto; margin: 10mm; } body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }",
  });

  const regenerate = async () => {
    try {
      await regenerateToken.mutateAsync(machine.id);
      toast.success("Novo QR gerado. A etiqueta antiga deixou de funcionar.");
      setConfirming(false);
    } catch (e) {
      toast.error(machineErrorMessage(e));
    }
  };

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) {
          setConfirming(false);
          onClose();
        }
      }}
    >
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Etiqueta de QR</DialogTitle>
          <DialogDescription>
            Cole na máquina. Quem escanear vê o histórico de manutenção, sem valores e sem precisar de login.
          </DialogDescription>
        </DialogHeader>

        {isBasic && (
          <p className="flex items-start gap-2 rounded-md border border-border bg-muted/40 p-3 text-xs text-muted-foreground">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
            As etiquetas de QR fazem parte dos planos Pro e Enterprise.
          </p>
        )}

        {/* A etiqueta impressa é sempre clara, independente do tema. */}
        <div className="flex justify-center">
          <div
            ref={labelRef}
            className="flex w-64 flex-col items-center rounded-lg border border-neutral-300 bg-white p-5 text-center text-neutral-950"
          >
            <div className="text-lg font-semibold leading-tight">{machine.tag}</div>
            {detail && <div className="mt-0.5 text-xs text-neutral-600">{detail}</div>}
            {clientName && <div className="text-xs text-neutral-600">{clientName}</div>}
            <div className="my-4">
              <QRCodeSVG value={url} size={168} level="M" marginSize={0} />
            </div>
            <div className="text-[11px] leading-snug text-neutral-700">
              Aponte a câmera do celular para ver o histórico de manutenção ou chamar o suporte.
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
          <a href={url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm text-primary hover:underline">
            <ExternalLink className="h-3.5 w-3.5" /> Abrir página da máquina
          </a>
          <Button onClick={() => print()}>
            <Printer className="mr-1.5 h-4 w-4" /> Imprimir etiqueta
          </Button>
        </div>

        {canRegenerate && (
          <div className="rounded-md border border-border p-3 text-sm">
            {confirming ? (
              <div className="flex flex-col gap-2">
                <p>
                  A etiqueta atual vai parar de funcionar e será preciso imprimir e colar uma nova. Use se a etiqueta vazou (foto,
                  ex-funcionário).
                </p>
                <div className="flex gap-2">
                  <Button size="sm" variant="destructive" onClick={regenerate} disabled={regenerateToken.isPending}>
                    {regenerateToken.isPending && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                    Gerar novo QR
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => setConfirming(false)} disabled={regenerateToken.isPending}>
                    Cancelar
                  </Button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirming(true)}
                className="inline-flex items-center gap-1.5 text-muted-foreground transition-colors hover:text-foreground"
              >
                <RefreshCw className="h-3.5 w-3.5" /> Gerar novo QR e invalidar o atual
              </button>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
