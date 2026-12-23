import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/hooks/use-auth";
import {
  createMachine,
  deleteMachine,
  listMachines,
  mergeMachines,
  regenerateMachineToken,
  unlinkReportMachine,
  updateMachine,
  type MachineInput,
} from "@/lib/machines";

export function useMachines() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const queryKey = ["machines", user?.id];

  const q = useQuery({
    queryKey,
    queryFn: listMachines,
    enabled: !!user,
  });

  const invalidate = () => qc.invalidateQueries({ queryKey: ["machines"] });
  // Juntar máquinas e desvincular OS também mudam a lista de OS.
  const invalidateWithReports = () => {
    invalidate();
    qc.invalidateQueries({ queryKey: ["reports"] });
  };

  return {
    machines: q.data ?? [],
    isLoading: q.isLoading,
    error: q.error,
    create: useMutation({ mutationFn: (m: MachineInput) => createMachine(m), onSuccess: invalidate }),
    update: useMutation({
      mutationFn: ({ id, data }: { id: string; data: Partial<MachineInput> }) => updateMachine(id, data),
      onSuccess: invalidate,
    }),
    remove: useMutation({ mutationFn: (id: string) => deleteMachine(id), onSuccess: invalidateWithReports }),
    merge: useMutation({
      mutationFn: ({ sourceId, targetId }: { sourceId: string; targetId: string }) => mergeMachines(sourceId, targetId),
      onSuccess: invalidateWithReports,
    }),
    regenerateToken: useMutation({ mutationFn: (id: string) => regenerateMachineToken(id), onSuccess: invalidate }),
    unlinkReport: useMutation({ mutationFn: (reportId: string) => unlinkReportMachine(reportId), onSuccess: invalidateWithReports }),
  };
}
