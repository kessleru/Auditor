import type { Request, RequestHandler } from 'express';
import { parseId } from '../../shared/params.js';
import type { PageViewerService } from './page-viewer.service.js';

export function createPageViewerController(
  service: PageViewerService,
  isAuditor: (req: Request) => boolean,
) {
  const forAuditor: RequestHandler = (req, res) => {
    res.json(service.forAuditor(parseId(req.params.id), parseId(req.params.institutionId)));
  };

  const forPublic: RequestHandler = (req, res) => {
    res.json(service.forPublic(parseId(req.params.id)));
  };

  const preview: RequestHandler = async (req, res) => {
    const auditor = isAuditor(req);
    const { html, csp } = await service.preview(parseId(req.params.id), {
      auditor,
      highContrast: req.query.modo === 'alto-contraste',
    });
    res
      .type('html')
      // Substitui a CSP do helmet: esta vale só para a página salva (ver preview-document.ts).
      .set('Content-Security-Policy', csp)
      .set('Cache-Control', auditor ? 'private, no-store' : 'public, max-age=300')
      .send(html);
  };

  const passes: RequestHandler = async (req, res) => {
    const auditor = isAuditor(req);
    res
      .set('Cache-Control', auditor ? 'private, no-store' : 'public, max-age=300')
      .json(await service.passes(parseId(req.params.id), { auditor }));
  };

  const screenReader: RequestHandler = async (req, res) => {
    const auditor = isAuditor(req);
    res
      .set('Cache-Control', auditor ? 'private, no-store' : 'public, max-age=300')
      .json(await service.screenReader(parseId(req.params.id), { auditor }));
  };

  return { forAuditor, forPublic, preview, passes, screenReader };
}
