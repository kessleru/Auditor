import { type RequestHandler, Router } from 'express';
import { publicRateLimit, SCREENSHOT_LIMIT } from '../../middlewares/rateLimit.js';
import type { createPageViewerController } from './page-viewer.controller.js';

/** Visualizador de páginas (ADR 0018): auditor, visão pública e o documento da página salva. */
export function createPageViewerRoutes(
  c: ReturnType<typeof createPageViewerController>,
  requireAuditor: RequestHandler,
) {
  const router = Router();
  router.get('/collections/:id/institutions/:institutionId/pages', requireAuditor, c.forAuditor);
  router.get('/public/institutions/:id/pages', publicRateLimit(SCREENSHOT_LIMIT), c.forPublic);
  router.get('/pages/:id/preview', publicRateLimit(SCREENSHOT_LIMIT), c.preview);
  router.get('/pages/:id/passes', publicRateLimit(SCREENSHOT_LIMIT), c.passes);
  router.get('/pages/:id/screen-reader', publicRateLimit(SCREENSHOT_LIMIT), c.screenReader);
  return router;
}
