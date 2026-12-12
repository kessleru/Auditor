import {
  type AssistiveCheckInput,
  currentTaskRecordingSchema,
  type TaskRecordingStart,
  type AssistiveCheckKind,
  type FindingValidationInput,
  inspectionFindingsSchema,
  inspectionIncompleteSchema,
  inspectionSummarySchema,
  portalAssistiveSchema,
  portalTasksSchema,
  type TaskInspectionInput,
  ruleBatchValidationResultSchema,
} from '@auditoria-rf/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { apiRequest } from '../../lib/api';

export const inspectionKeys = {
  summary: (c: number) => ['inspection', c] as const,
  findings: (c: number, i: number) => ['inspection', c, i, 'findings'] as const,
  // Fora do prefixo ['inspection', c, i]: o resultado do axe não muda depois da coleta e não deve
  // ser relido a cada validação salva.
  incomplete: (c: number, i: number) => ['inspection-incomplete', c, i] as const,
  tasks: (c: number, i: number) => ['inspection', c, i, 'tasks'] as const,
  assistive: (c: number, i: number) => ['inspection', c, i, 'assistive'] as const,
};

export const useInspectionSummary = (c: number) =>
  useQuery({
    queryKey: inspectionKeys.summary(c),
    queryFn: () =>
      apiRequest(`/collections/${c}/inspection-summary`, { schema: inspectionSummarySchema }),
  });

export function useSetSample(c: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (institutionIds: number[]) =>
      apiRequest(`/collections/${c}/inspection-sample`, {
        method: 'PUT',
        body: { institutionIds },
        schema: inspectionSummarySchema,
      }),
    onSuccess: (data) => qc.setQueryData(inspectionKeys.summary(c), data),
  });
}

export const useInspectionFindings = (c: number, i: number) =>
  useQuery({
    queryKey: inspectionKeys.findings(c, i),
    queryFn: () =>
      apiRequest(`/collections/${c}/institutions/${i}/findings?groupBy=page`, {
        schema: inspectionFindingsSchema,
      }),
  });

export const useInspectionIncomplete = (c: number, i: number) =>
  useQuery({
    queryKey: inspectionKeys.incomplete(c, i),
    staleTime: Infinity,
    queryFn: () =>
      apiRequest(`/collections/${c}/institutions/${i}/incomplete`, {
        schema: inspectionIncompleteSchema,
      }),
  });

export const usePortalTasks = (c: number, i: number) =>
  useQuery({
    queryKey: inspectionKeys.tasks(c, i),
    queryFn: async () =>
      (await apiRequest(`/collections/${c}/institutions/${i}/tasks`, { schema: portalTasksSchema }))
        .tasks,
  });

export const usePortalAssistive = (c: number, i: number) =>
  useQuery({
    queryKey: inspectionKeys.assistive(c, i),
    queryFn: async () =>
      (
        await apiRequest(`/collections/${c}/institutions/${i}/assistive-checks`, {
          schema: portalAssistiveSchema,
        })
      ).pages,
  });

/** Depois de registrar algo, atualiza o portal e o resumo da subamostra (contagens das abas). */
function useRefresh(c: number, i: number) {
  const qc = useQueryClient();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: inspectionKeys.summary(c) }),
      qc.invalidateQueries({ queryKey: ['inspection', c, i] }),
    ]);
}

export function useValidateFinding(c: number, i: number) {
  const refresh = useRefresh(c, i);
  return useMutation({
    mutationFn: ({ findingId, ...input }: FindingValidationInput & { findingId: number }) =>
      apiRequest(`/findings/${findingId}/validation`, {
        method: 'PATCH',
        body: input,
        schema: z.unknown(),
      }),
    onSuccess: refresh,
  });
}

/** Confirma de uma vez os pendentes de uma regra no portal (ADR 0019). */
export function useValidateRule(c: number, i: number) {
  const refresh = useRefresh(c, i);
  return useMutation({
    mutationFn: (ruleId: string) =>
      apiRequest(`/collections/${c}/institutions/${i}/rule-validations`, {
        method: 'POST',
        body: { ruleId },
        schema: ruleBatchValidationResultSchema,
      }),
    onSuccess: refresh,
  });
}

export function useSaveTaskInspection(c: number, i: number) {
  const refresh = useRefresh(c, i);
  return useMutation({
    mutationFn: (input: TaskInspectionInput) =>
      apiRequest('/task-inspections', { method: 'POST', body: input, schema: z.unknown() }),
    onSuccess: refresh,
  });
}

export function useSaveAssistiveCheck(c: number, i: number) {
  const refresh = useRefresh(c, i);
  return useMutation({
    mutationFn: ({
      pageId,
      kind,
      ...input
    }: AssistiveCheckInput & { pageId: number; kind: AssistiveCheckKind }) =>
      apiRequest(`/assistive-checks/${pageId}/${kind}`, {
        method: 'PUT',
        body: input,
        schema: z.unknown(),
      }),
    onSuccess: refresh,
  });
}

/** Gravação automática da tarefa-alvo (ADR 0027): atualiza a cada segundo enquanto grava. */
const recordingKey = ['task-recording'] as const;

export function useTaskRecording() {
  return useQuery({
    queryKey: recordingKey,
    queryFn: () =>
      apiRequest('/task-recordings/current', { schema: currentTaskRecordingSchema }).then(
        (r) => r.recording,
      ),
    refetchInterval: (q) => (q.state.data?.running ? 1000 : false),
  });
}

export function useTaskRecordingActions() {
  const qc = useQueryClient();
  const set = (r: z.infer<typeof currentTaskRecordingSchema>) =>
    qc.setQueryData(recordingKey, r.recording);
  const start = useMutation({
    mutationFn: (input: TaskRecordingStart) =>
      apiRequest('/task-recordings', {
        method: 'POST',
        body: input,
        schema: currentTaskRecordingSchema,
      }),
    onSuccess: set,
  });
  const stop = useMutation({
    mutationFn: () =>
      apiRequest('/task-recordings/current/stop', {
        method: 'POST',
        schema: currentTaskRecordingSchema,
      }),
    onSuccess: set,
  });
  const discard = useMutation({
    mutationFn: () => apiRequest('/task-recordings/current', { method: 'DELETE' }),
    onSuccess: () => qc.setQueryData(recordingKey, null),
  });
  return { start, stop, discard };
}
