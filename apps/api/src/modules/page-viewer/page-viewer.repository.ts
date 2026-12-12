import type { PageFunctionKey } from '@auditoria-rf/contracts';
import { and, asc, eq } from 'drizzle-orm';
import type { DB } from '../../db/client.js';
import {
  collectionPages,
  collections,
  findings,
  institutions,
  pageFunctions,
  routes,
} from '../../db/schema.js';

export function createPageViewerRepository(db: DB) {
  return {
    findInstitution(id: number) {
      return db
        .select({ id: institutions.id, name: institutions.name, acronym: institutions.acronym })
        .from(institutions)
        .where(eq(institutions.id, id))
        .get();
    },

    findCollection(id: number) {
      return db
        .select({ id: collections.id, finishedAt: collections.finishedAt })
        .from(collections)
        .where(eq(collections.id, id))
        .get();
    },

    /** Páginas de um portal numa coleta, na ordem em que entraram na fila. */
    pagesOf(collectionId: number, institutionId: number) {
      return db
        .select({
          id: collectionPages.id,
          status: collectionPages.status,
          error: collectionPages.error,
          snapshotPath: collectionPages.snapshotPath,
          highContrastJson: collectionPages.highContrastJson,
          url: routes.url,
          functionKey: pageFunctions.key,
        })
        .from(collectionPages)
        .innerJoin(routes, eq(routes.id, collectionPages.routeId))
        .leftJoin(pageFunctions, eq(pageFunctions.id, collectionPages.functionId))
        .where(
          and(
            eq(collectionPages.collectionId, collectionId),
            eq(routes.institutionId, institutionId),
          ),
        )
        .orderBy(asc(collectionPages.id))
        .all()
        .map((p) => ({ ...p, functionKey: p.functionKey as PageFunctionKey | null }));
    },

    /** Achados de um portal numa coleta, com o que o painel mostra. */
    findingsOf(collectionId: number, institutionId: number) {
      return db
        .select({
          id: findings.id,
          collectionPageId: findings.collectionPageId,
          fingerprint: findings.fingerprint,
          ruleId: findings.ruleId,
          help: findings.help,
          helpUrl: findings.helpUrl,
          wcagCriteria: findings.wcagCriteria,
          principle: findings.principle,
          severity: findings.severity,
          validation: findings.validation,
          validationNote: findings.validationNote,
          validatedAutomatically: findings.validatedAutomatically,
          selector: findings.selector,
          htmlSnippet: findings.htmlSnippet,
          screenshotPath: findings.screenshotPath,
          evidenceJson: findings.evidenceJson,
        })
        .from(findings)
        .innerJoin(collectionPages, eq(collectionPages.id, findings.collectionPageId))
        .innerJoin(routes, eq(routes.id, collectionPages.routeId))
        .where(
          and(
            eq(collectionPages.collectionId, collectionId),
            eq(routes.institutionId, institutionId),
          ),
        )
        .orderBy(asc(findings.id))
        .all();
    },

    /** Uma página, com a coleta e o portal a que pertence (para decidir quem pode ver). */
    findPage(id: number) {
      return db
        .select({
          id: collectionPages.id,
          collectionId: collectionPages.collectionId,
          institutionId: routes.institutionId,
          status: collectionPages.status,
          snapshotPath: collectionPages.snapshotPath,
          url: routes.url,
        })
        .from(collectionPages)
        .innerJoin(routes, eq(routes.id, collectionPages.routeId))
        .where(eq(collectionPages.id, id))
        .get();
    },
  };
}

export type PageViewerRepository = ReturnType<typeof createPageViewerRepository>;
