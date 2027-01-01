import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAccess } from "@/hooks/use-access";
import { useAuth } from "@/hooks/use-auth";
import { useTechnicians } from "@/hooks/use-data";
import {
  DEFAULT_PART_MARGIN, addReportPart, canSeePartValues, getPartMargin, listReportParts, listStockForOs,
  removePartReceipt, reverseReportPart, savePartMargin, setReportPartValues, uploadPartReceipt,
  type NewReportPart, type PartValues,
} from "@/lib/parts";

export function useCanSeePartValues(): boolean {
  return canSeePartValues(useAccess());
}

/** Nome de quem registrou. Login sem cadastro de técnico aparece como "escritório". */
export function useAuthorName(): (userId: string | null) => string {
  const { user } = useAuth();
  const { technicians } = useTechnicians();
  return (userId) => {
    if (!userId) return "usuário removido";
    if (userId === user?.id) return "você";
    return technicians.find((t) => t.userId === userId)?.name ?? "escritório";
  };
}

export function useReportParts(activityId: string | undefined) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["report_parts", activityId],
    queryFn: () => listReportParts(activityId!),
    enabled: !!activityId,
  });
  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["report_parts", activityId] });
    qc.invalidateQueries({ queryKey: ["stock_for_os"] });
    qc.invalidateQueries({ queryKey: ["inventory_items"] });
    qc.invalidateQueries({ queryKey: ["inventory_movements"] });
  };
  return {
    parts: q.data ?? [],
    isLoading: q.isLoading,
    error: q.error,
    addPart: useMutation({
      mutationFn: async ({ receipt, ...part }: Omit<NewReportPart, "activityId" | "receiptPath"> & { receipt?: File | null }) => {
        const receiptPath = receipt ? await uploadPartReceipt(user!.id, activityId!, receipt) : null;
        try {
          await addReportPart({ ...part, activityId: activityId!, receiptPath });
        } catch (e) {
          if (receiptPath) await removePartReceipt(receiptPath).catch(() => {});
          throw e;
        }
      },
      onSuccess: invalidate,
    }),
    reversePart: useMutation({
      mutationFn: (v: { partId: string; reason: string }) => reverseReportPart(v.partId, v.reason),
      onSuccess: invalidate,
    }),
    setValues: useMutation({
      mutationFn: (v: { partId: string; values: PartValues }) => setReportPartValues(v.partId, v.values),
      onSuccess: invalidate,
    }),
  };
}

export function useStockForOs(enabled: boolean) {
  const { companyId } = useAccess();
  const q = useQuery({ queryKey: ["stock_for_os", companyId], queryFn: listStockForOs, enabled: enabled && !!companyId });
  return { stock: q.data ?? [], isLoading: q.isLoading };
}

export function usePartMargin() {
  const { companyId } = useAccess();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["part_margin", companyId],
    queryFn: () => getPartMargin(companyId!),
    enabled: !!companyId,
  });
  return {
    marginPct: q.data ?? DEFAULT_PART_MARGIN,
    isLoading: q.isLoading,
    saveMargin: useMutation({
      mutationFn: (pct: number) => savePartMargin(companyId!, pct),
      onSuccess: () => qc.invalidateQueries({ queryKey: ["part_margin", companyId] }),
    }),
  };
}
