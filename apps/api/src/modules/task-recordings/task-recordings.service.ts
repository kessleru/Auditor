import { TASK_LIMITS, type TaskRecording, type TaskRecordingStart } from '@auditoria-rf/contracts';
import type { Browser } from 'playwright';
import {
  startTaskRecording,
  type TaskRecorderSession,
} from '../../infra/recorder/task-recorder.js';
import { AppError } from '../../shared/errors.js';
import type { InspectionsService } from '../inspections/inspections.service.js';

export interface TaskRecordingsDeps {
  /** Abre o navegador visível; nos testes, um navegador sem tela. */
  launch: () => Promise<Browser>;
  /** Há tela para mostrar o navegador? Num servidor sem tela, a gravação não abre. */
  hasDisplay: () => boolean;
}

/** Linux sem DISPLAY/WAYLAND_DISPLAY = servidor ou contêiner sem tela. */
export const hasDisplay = () =>
  process.platform !== 'linux' || Boolean(process.env.DISPLAY || process.env.WAYLAND_DISPLAY);

/** Uma gravação por auditor, só em memória: o que vale é o que o auditor salva depois. */
export function createTaskRecordingsService(
  inspections: Pick<InspectionsService, 'taskStartUrl'>,
  deps: TaskRecordingsDeps,
) {
  const sessions = new Map<number, { taskId: number; session: TaskRecorderSession }>();

  const view = (taskId: number, session: TaskRecorderSession): TaskRecording => ({
    taskId,
    ...session.state(),
  });

  return {
    async start(input: TaskRecordingStart, auditorId: number): Promise<TaskRecording> {
      const url = inspections.taskStartUrl(input.collectionId, input.institutionId, input.taskId);
      if (!deps.hasDisplay()) {
        throw new AppError(
          409,
          'NO_DISPLAY',
          'A gravação abre um navegador na sua tela, mas o sistema subiu sem acesso a ela. Rode ./auditoria.sh de novo com a sessão gráfica aberta, ou conte à mão.',
        );
      }
      await sessions.get(auditorId)?.session.stop();
      let session: TaskRecorderSession;
      try {
        session = await startTaskRecording(deps.launch, url, TASK_LIMITS);
      } catch (error) {
        throw new AppError(
          503,
          'RECORDER_UNAVAILABLE',
          `Não foi possível abrir o navegador de gravação (${(error as Error).message.split('\n')[0]}). Se a sessão gráfica foi reiniciada, rode ./auditoria.sh de novo; ou conte à mão.`,
        );
      }
      sessions.set(auditorId, { taskId: input.taskId, session });
      return view(input.taskId, session);
    },

    current(auditorId: number): TaskRecording | null {
      const current = sessions.get(auditorId);
      return current ? view(current.taskId, current.session) : null;
    },

    async stop(auditorId: number): Promise<TaskRecording | null> {
      const current = sessions.get(auditorId);
      if (!current) return null;
      await current.session.stop();
      return view(current.taskId, current.session);
    },

    /** Descarta a gravação depois que o auditor salvou ou desistiu. */
    async discard(auditorId: number) {
      await sessions.get(auditorId)?.session.stop();
      sessions.delete(auditorId);
    },
  };
}

export type TaskRecordingsService = ReturnType<typeof createTaskRecordingsService>;
