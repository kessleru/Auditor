import {
  highContrastSchema,
  screenReaderReadingSchema,
  isTemplateProblem,
  type HighContrast,
  type PagePasses,
  type PageViewer,
  type PageViewerMarker,
} from '@auditoria-rf/contracts';
import type { AxeResults } from 'axe-core';
import { criteriaFromTags, selectorOf } from '../../infra/auditor/axe-mapping.js';
import { VIEWPORT } from '../../infra/auditor/page-auditor.js';
import { ruleTexts } from '../../infra/auditor/rule-texts.js';
import {
  buildPreviewDocument,
  type PreviewDocument,
} from '../../infra/preview/preview-document.js';
import type { SnapshotStorage } from '../../infra/storage/snapshot-storage.js';
import { NotFoundError } from '../../shared/errors.js';
import { screenshotUrlOf } from '../findings/finding-example.js';
import type { ReportsRepository } from '../reports/reports.repository.js';
import type { PageViewerRepository } from './page-viewer.repository.js';

/** Documento da página salva com as marcações, servido por `GET /pages/:id/preview`. */
export const previewUrlOf = (pageId: number) => `/api/v1/pages/${pageId}/preview`;

export const highContrastPreviewUrlOf = (pageId: number) =>
  `/api/v1/pages/${pageId}/preview?modo=alto-contraste`;

export const screenReaderUrlOf = (pageId: number) => `/api/v1/pages/${pageId}/screen-reader`;

export const passesUrlOf = (pageId: number) => `/api/v1/pages/${pageId}/passes`;

const MAX_PASS_NODES = 50;

function parseHighContrast(json: string | null): HighContrast | null {
  if (!json) return null;
  try {
    const parsed = highContrastSchema.safeParse(JSON.parse(json));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** Endereços finais já lidos do resultado do axe (o arquivo é grande; o endereço não muda). */
const MAX_CACHED_URLS = 500;

/**
 * Visualizador de páginas (ADR 0018). O auditor vê qualquer coleta, com todos os achados (e a
 * situação de cada um); a visão pública vê só a coleta que a visão pública usa (a terminada mais
 * recente de cada instituição; ADR 0006) e só achados confirmados.
 */
export function createPageViewerService(
  repo: PageViewerRepository,
  reports: Pick<ReportsRepository, 'finishedCollectionsOf'>,
  storage: SnapshotStorage,
) {
  const finalUrls = new Map<number, string>();

  /** Liga o resumo do alto contraste à página salva nesse modo, se ela estiver no disco. */
  const withPreview = (
    page: { id: number; snapshotPath: string | null },
    result: HighContrast | null,
  ): HighContrast | null =>
    result && {
      ...result,
      previewUrl:
        page.snapshotPath && storage.exists(storage.highContrastPathFor(page.snapshotPath))
          ? highContrastPreviewUrlOf(page.id)
          : null,
    };

  const publicCollectionOf = (institutionId: number) =>
    reports.finishedCollectionsOf(institutionId).at(-1) ?? null;

  function build(
    collection: { id: number; finishedAt: Date | null },
    institutionId: number,
    scope: 'confirmed' | 'all',
  ): PageViewer {
    const institution = repo.findInstitution(institutionId);
    if (!institution) throw new NotFoundError('Instituição não encontrada.');
    const pages = repo.pagesOf(collection.id, institutionId);
    if (pages.length === 0) throw new NotFoundError('Este portal não tem páginas nesta coleta.');
    const all = repo.findingsOf(collection.id, institutionId);
    const shown = all.filter((f) => (scope === 'confirmed' ? f.validation === 'confirmed' : true));

    // Mesmo problema em várias páginas: conta como na métrica (falso positivo não conta).
    const evaluated = pages.filter((p) => p.status === 'done').length;
    const pagesByProblem = new Map<string, Set<number>>();
    for (const f of all) {
      if (f.validation === 'false_positive') continue;
      if (scope === 'confirmed' && f.validation !== 'confirmed') continue;
      const set = pagesByProblem.get(f.fingerprint) ?? new Set<number>();
      set.add(f.collectionPageId);
      pagesByProblem.set(f.fingerprint, set);
    }

    return {
      institution,
      collectionId: collection.id,
      collectedAt: collection.finishedAt?.toISOString() ?? null,
      viewport: VIEWPORT,
      scope,
      pages: pages
        // Na visão pública, só o que foi avaliado: página que falhou não tem o que mostrar.
        .filter((p) => scope === 'all' || p.status === 'done')
        .map((page) => {
          const markers = shown
            .filter((f) => f.collectionPageId === page.id)
            .map((f, index): PageViewerMarker => {
              const problemPages = pagesByProblem.get(f.fingerprint)?.size ?? 0;
              return {
                findingId: f.id,
                number: index + 1,
                ruleId: f.ruleId,
                ...ruleTexts(f.ruleId, f.help),
                helpUrl: f.helpUrl,
                wcagCriteria: f.wcagCriteria,
                principle: f.principle,
                severity: f.severity,
                validation: f.validation,
                validationNote: scope === 'all' ? f.validationNote : null,
                validatedAutomatically: f.validatedAutomatically,
                selector: f.selector,
                htmlSnippet: f.htmlSnippet,
                screenshotUrl: f.screenshotPath ? screenshotUrlOf(f.id) : null,
                evidence: f.evidenceJson,
                problemPages,
                template: isTemplateProblem(problemPages, evaluated),
              };
            });
          const evaluatedPage = page.status === 'done' && !!page.snapshotPath;
          return {
            pageId: page.id,
            functionKey: page.functionKey,
            url: page.url,
            status: page.status,
            error: page.error,
            previewUrl: evaluatedPage ? previewUrlOf(page.id) : null,
            markers,
            highContrast:
              scope === 'all' ? withPreview(page, parseHighContrast(page.highContrastJson)) : null,
            passesUrl: evaluatedPage ? passesUrlOf(page.id) : null,
            screenReaderUrl:
              evaluatedPage && storage.exists(storage.screenReaderPathFor(page.snapshotPath!))
                ? screenReaderUrlOf(page.id)
                : null,
          };
        }),
    };
  }

  /** Endereço em que a página estava ao ser avaliada (base dos recursos relativos). */
  async function finalUrlOf(page: { id: number; url: string; snapshotPath: string }) {
    const cached = finalUrls.get(page.id);
    if (cached) return cached;
    let url = page.url;
    try {
      const results = JSON.parse(await storage.read(storage.resultsPathFor(page.snapshotPath)));
      if (typeof results?.url === 'string' && results.url) url = results.url;
    } catch {
      // Sem o resultado bruto (coleta antiga): fica o endereço da rota.
    }
    if (finalUrls.size >= MAX_CACHED_URLS) finalUrls.clear();
    finalUrls.set(page.id, url);
    return url;
  }

  return {
    /** Visão do auditor: qualquer coleta, todos os achados. */
    forAuditor(collectionId: number, institutionId: number): PageViewer {
      const collection = repo.findCollection(collectionId);
      if (!collection) throw new NotFoundError('Coleta não encontrada.');
      return build(collection, institutionId, 'all');
    },

    /** Visão pública: a coleta que a visão pública usa, só achados confirmados. */
    forPublic(institutionId: number): PageViewer {
      const collection = publicCollectionOf(institutionId);
      if (!collection) throw new NotFoundError('Esta instituição ainda não tem coleta publicada.');
      return build(collection, institutionId, 'confirmed');
    },

    /** Leitura simulada de leitor de tela; mesmo acesso da página salva (ADR 0024). */
    async screenReader(pageId: number, { auditor }: { auditor: boolean }) {
      const page = repo.findPage(pageId);
      if (!page || page.status !== 'done' || !page.snapshotPath) {
        throw new NotFoundError('Página não encontrada.');
      }
      if (!auditor && publicCollectionOf(page.institutionId)?.id !== page.collectionId) {
        throw new NotFoundError('Página não encontrada.');
      }
      try {
        return screenReaderReadingSchema.parse(
          JSON.parse(await storage.read(storage.screenReaderPathFor(page.snapshotPath))),
        );
      } catch {
        throw new NotFoundError('A leitura desta página não está disponível.');
      }
    },

    /**
     * Regras em que a página passou, lidas do resultado bruto do axe. Mesmo acesso da página
     * salva: sem sessão, só páginas da coleta pública.
     */
    async passes(pageId: number, { auditor }: { auditor: boolean }): Promise<PagePasses> {
      const page = repo.findPage(pageId);
      if (!page || page.status !== 'done' || !page.snapshotPath) {
        throw new NotFoundError('Página não encontrada.');
      }
      if (!auditor && publicCollectionOf(page.institutionId)?.id !== page.collectionId) {
        throw new NotFoundError('Página não encontrada.');
      }
      let results: AxeResults;
      try {
        results = JSON.parse(await storage.read(storage.resultsPathFor(page.snapshotPath)));
      } catch {
        throw new NotFoundError('O resultado desta página não está mais no disco.');
      }
      const rules = (results.passes ?? [])
        .map((rule) => ({
          ruleId: rule.id,
          title: ruleTexts(rule.id, rule.help).title,
          wcagCriteria: criteriaFromTags(rule.tags).join(', '),
          helpUrl: rule.helpUrl,
          count: rule.nodes.length,
          nodes: rule.nodes.slice(0, MAX_PASS_NODES).map((n) => ({
            selector: selectorOf(n.target),
            html: n.html.slice(0, 300),
          })),
        }))
        .sort((a, b) => b.count - a.count || a.title.localeCompare(b.title, 'pt-BR'));
      return { pageId, rules };
    },

    /**
     * A página salva com o script de marcações. Sem sessão, só páginas da coleta pública da
     * instituição; o resto responde 404, como se não existisse.
     */
    async preview(
      pageId: number,
      { auditor, highContrast = false }: { auditor: boolean; highContrast?: boolean },
    ): Promise<PreviewDocument> {
      const page = repo.findPage(pageId);
      if (!page || page.status !== 'done' || !page.snapshotPath) {
        throw new NotFoundError('Página não encontrada.');
      }
      if (!auditor && publicCollectionOf(page.institutionId)?.id !== page.collectionId) {
        throw new NotFoundError('Página não encontrada.');
      }
      // O modo alto contraste é só para o auditor, como o resumo dele (ADR 0022).
      if (highContrast && !auditor) throw new NotFoundError('Página não encontrada.');
      const snapshotPath = page.snapshotPath;
      let html: string;
      try {
        html = await storage.read(
          highContrast ? storage.highContrastPathFor(snapshotPath) : snapshotPath,
        );
      } catch {
        throw new NotFoundError('O arquivo desta página não está mais no disco.');
      }
      return buildPreviewDocument(html, await finalUrlOf({ ...page, snapshotPath }));
    },
  };
}

export type PageViewerService = ReturnType<typeof createPageViewerService>;
