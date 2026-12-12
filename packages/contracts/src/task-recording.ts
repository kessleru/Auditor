import { z } from 'zod';

/**
 * Gravação automática da tarefa-alvo (ADR 0027): o sistema abre um navegador visível e conta as
 * interações, o tempo e o caminho enquanto o auditor executa a tarefa.
 */
export const taskRecordingStartSchema = z.object({
  collectionId: z.number().int().positive(),
  institutionId: z.number().int().positive(),
  taskId: z.number().int().positive(),
});
export type TaskRecordingStart = z.infer<typeof taskRecordingStartSchema>;

export const taskRecordingEndReasons = ['stopped', 'closed', 'limit'] as const;

export const taskRecordingSchema = z.object({
  taskId: z.number().int(),
  running: z.boolean(),
  seconds: z.number().int(),
  interactions: z.number().int(),
  /** Níveis do início até a página atual, sem contar idas e voltas. */
  depth: z.number().int(),
  /** Páginas visitadas, na ordem (título, ou o endereço sem título). */
  path: z.array(z.object({ url: z.string(), title: z.string() })),
  endedReason: z.enum(taskRecordingEndReasons).nullable(),
});
export type TaskRecording = z.infer<typeof taskRecordingSchema>;

export const currentTaskRecordingSchema = z.object({ recording: taskRecordingSchema.nullable() });
