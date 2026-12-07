import { z } from 'zod';
import { findingValidations, pageFunctionKeys, severities, wcagPrinciples } from './domain.js';
import { findingEvidenceSchema } from './findings.js';

// Visualizador de páginas (ADR 0018): cada página auditada de um portal reaberta como estava na
// coleta, com uma caixa sobre cada elemento reprovado. Os textos ficam no painel do sistema.

/** Um achado desenhado na página: número na lista, onde está e o que é. */
export const pageViewerMarkerSchema = z.object({
  findingId: z.number().int(),
  /** Posição na lista da página (1, 2, 3...): liga a caixa ao item do painel. */
  number: z.number().int().positive(),
  ruleId: z.string(),
  title: z.string(),
  description: z.string(),
  helpUrl: z.string(),
  wcagCriteria: z.string(),
  principle: z.enum(wcagPrinciples),
  severity: z.enum(severities),
  validation: z.enum(findingValidations),
  validationNote: z.string().nullable(),
  selector: z.string(),
  htmlSnippet: z.string(),
  screenshotUrl: z.string().nullable(),
  evidence: findingEvidenceSchema.nullable(),
  /** Em quantas páginas avaliadas do portal o mesmo problema aparece (template: ≥ 80%). */
  problemPages: z.number().int().nonnegative(),
  template: z.boolean(),
});
export type PageViewerMarker = z.infer<typeof pageViewerMarkerSchema>;

export const pageViewerPageSchema = z.object({
  pageId: z.number().int(),
  functionKey: z.enum(pageFunctionKeys).nullable(),
  url: z.string(),
  status: z.enum(['queued', 'running', 'done', 'failed']),
  /** Motivo da falha (página sem dado); `null` nas avaliadas. */
  error: z.string().nullable(),
  /** Documento da página salva com as marcações; `null` sem snapshot (falhou ou na fila). */
  previewUrl: z.string().nullable(),
  markers: z.array(pageViewerMarkerSchema),
});
export type PageViewerPage = z.infer<typeof pageViewerPageSchema>;

export const pageViewerSchema = z.object({
  institution: z.object({ id: z.number().int(), name: z.string(), acronym: z.string() }),
  collectionId: z.number().int(),
  collectedAt: z.string().nullable(),
  /** Janela usada na coleta: a página é mostrada nessa largura, em escala. */
  viewport: z.object({ width: z.number().int(), height: z.number().int() }),
  /** `confirmed` na visão pública (só achados confirmados); `all` para o auditor. */
  scope: z.enum(['confirmed', 'all']),
  pages: z.array(pageViewerPageSchema),
});
export type PageViewer = z.infer<typeof pageViewerSchema>;
