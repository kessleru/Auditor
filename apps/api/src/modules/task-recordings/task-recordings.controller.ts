import { taskRecordingStartSchema } from '@auditoria-rf/contracts';
import type { RequestHandler } from 'express';
import type { TaskRecordingsService } from './task-recordings.service.js';

export function createTaskRecordingsController(service: TaskRecordingsService) {
  const auditorId = (req: Parameters<RequestHandler>[0]) => (req.auditor as { id: number }).id;
  const start: RequestHandler = async (req, res) => {
    const input = taskRecordingStartSchema.parse(req.body);
    res.status(201).json({ recording: await service.start(input, auditorId(req)) });
  };
  const current: RequestHandler = (req, res) => {
    res.json({ recording: service.current(auditorId(req)) });
  };
  const stop: RequestHandler = async (req, res) => {
    res.json({ recording: await service.stop(auditorId(req)) });
  };
  const discard: RequestHandler = async (req, res) => {
    await service.discard(auditorId(req));
    res.status(204).end();
  };
  return { start, current, stop, discard };
}
