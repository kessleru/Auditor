import { type RequestHandler, Router } from 'express';
import type { createTaskRecordingsController } from './task-recordings.controller.js';

/** Gravação automática da tarefa-alvo (ADR 0027), sempre com sessão de auditor. */
export function createTaskRecordingsRoutes(
  c: ReturnType<typeof createTaskRecordingsController>,
  requireAuditor: RequestHandler,
) {
  const router = Router();
  router.post('/task-recordings', requireAuditor, c.start);
  router.get('/task-recordings/current', requireAuditor, c.current);
  router.post('/task-recordings/current/stop', requireAuditor, c.stop);
  router.delete('/task-recordings/current', requireAuditor, c.discard);
  return router;
}
