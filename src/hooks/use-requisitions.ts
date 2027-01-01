import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAccess } from "@/hooks/use-access";
import {
  addQuote, buyRequisition, cancelRequisition, createRequisition, deleteQuote, listQuotes, listReportRequests,
  listRequisitions, receiveRequisition, setRequisitionStatus,
  type NewRequisition, type Purchase, type RequisitionQuote, type RequisitionStatus,
} from "@/lib/requisitions";

/** Receber uma compra mexe no estoque e nas peças da OS, então tudo isso é recarregado. */
function useInvalidate() {
  const qc = useQueryClient();
  return () => {
    for (const key of ["requisitions", "report_requests", "inventory_items", "inventory_movements", "stock_for_os", "report_parts"]) {
      qc.invalidateQueries({ queryKey: [key] });
    }
  };
}

export function useCreateRequisition() {
  return useMutation({ mutationFn: (r: NewRequisition) => createRequisition(r), onSuccess: useInvalidate() });
}

export function useRequisitions() {
  const { companyId } = useAccess();
  const onSuccess = useInvalidate();
  const q = useQuery({ queryKey: ["requisitions", companyId], queryFn: listRequisitions, enabled: !!companyId });
  return {
    requisitions: q.data ?? [],
    isLoading: q.isLoading,
    error: q.error,
    setStatus: useMutation({
      mutationFn: (v: { id: string; status: RequisitionStatus }) => setRequisitionStatus(v.id, v.status),
      onSuccess,
    }),
    buy: useMutation({ mutationFn: (p: Purchase) => buyRequisition(p), onSuccess }),
    receive: useMutation({
      mutationFn: (v: { id: string; addToReport: boolean }) => receiveRequisition(v.id, v.addToReport),
      onSuccess,
    }),
    cancel: useMutation({ mutationFn: (v: { id: string; reason: string }) => cancelRequisition(v.id, v.reason), onSuccess }),
  };
}

export function useReportRequests(activityId: string) {
  const q = useQuery({ queryKey: ["report_requests", activityId], queryFn: () => listReportRequests(activityId) });
  return { requests: q.data ?? [], isLoading: q.isLoading, error: q.error };
}

export function useRequisitionQuotes(requisitionId: string) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["requisition_quotes", requisitionId], queryFn: () => listQuotes(requisitionId) });
  const onSuccess = () => {
    qc.invalidateQueries({ queryKey: ["requisition_quotes", requisitionId] });
    qc.invalidateQueries({ queryKey: ["requisitions"] });
  };
  return {
    quotes: q.data ?? [],
    isLoading: q.isLoading,
    addQuote: useMutation({
      mutationFn: (v: { supplier: string; value: number; file: File | null }) => addQuote({ ...v, requisitionId }),
      onSuccess,
    }),
    deleteQuote: useMutation({ mutationFn: (v: RequisitionQuote) => deleteQuote(v), onSuccess }),
  };
}
