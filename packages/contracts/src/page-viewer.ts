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
  /** Regra objetiva confirmada pelo sistema na coleta (ADR 0026). */
  validatedAutomatically: z.boolean(),
  selector: z.string(),
  htmlSnippet: z.string(),
  screenshotUrl: z.string().nullable(),
  evidence: findingEvidenceSchema.nullable(),
  /** Em quantas páginas avaliadas do portal o mesmo problema aparece (template: ≥ 80%). */
  problemPages: z.number().int().nonnegative(),
  template: z.boolean(),
});
export type PageViewerMarker = z.infer<typeof pageViewerMarkerSchema>;

/**
 * Teste do modo de alto contraste do próprio portal (ADR 0022): o motor acha o botão, clica e
 * mede só a regra de contraste de novo. Fica à parte; a métrica principal não muda.
 */
export const highContrastSchema = z.object({
  found: z.boolean(),
  control: z.string().nullable(),
  /** O próprio botão reprova em contraste (técnica G174 exige que ele seja legível). */
  controlFailsContrast: z.boolean().nullable(),
  changed: z.boolean(),
  /** Elementos reprovados em contraste antes do clique. */
  before: z.number().int().nonnegative(),
  violations: z.number().int().nonnegative(),
  passes: z.number().int().nonnegative(),
  incomplete: z.number().int().nonnegative(),
  failing: z.array(z.object({ selector: z.string(), html: z.string() })),
  error: z.string().nullable(),
  /** Pelo nome e visível; pelo nome, escondido num menu (acionado por script); ou só pela classe. */
  detection: z.enum(['name', 'hidden', 'attribute']).optional(),
  /** O modo usa filtro CSS (ex.: `invert`), que o axe não considera ao calcular contraste. */
  usesFilter: z.boolean().optional(),
  /** A página salva já no modo alto contraste (`null`: coleta anterior ou não gravada). */
  previewUrl: z.string().nullable().optional(),
});
export type HighContrast = z.infer<typeof highContrastSchema>;

/** Uma regra em que a página passou, com os elementos aprovados (para conferir na página). */
export const pagePassSchema = z.object({
  ruleId: z.string(),
  title: z.string(),
  wcagCriteria: z.string(),
  helpUrl: z.string(),
  /** Quantos elementos passaram; `nodes` traz no máximo 50. */
  count: z.number().int().nonnegative(),
  nodes: z.array(z.object({ selector: z.string(), html: z.string() })),
});
export type PagePass = z.infer<typeof pagePassSchema>;

export const pagePassesSchema = z.object({
  pageId: z.number().int(),
  rules: z.array(pagePassSchema),
});
export type PagePasses = z.infer<typeof pagePassesSchema>;

/** Uma parte da página como um leitor de tela a recebe (simulação; ADR 0024). */
export const screenReaderItemSchema = z.object({
  kind: z.enum(['landmark', 'heading', 'control', 'image', 'list', 'table', 'frame', 'text']),
  role: z.string(),
  name: z.string(),
  level: z.number().int().optional(),
  states: z.array(z.string()).optional(),
  count: z.number().int().optional(),
  selector: z.string(),
  hidden: z.boolean().optional(),
});
export type ScreenReaderItem = z.infer<typeof screenReaderItemSchema>;

export const screenReaderReadingSchema = z.object({
  items: z.array(screenReaderItemSchema),
  /** O que o leitor diz de cada elemento com achado, pelo seletor do axe. */
  bySelector: z.record(z.string(), screenReaderItemSchema),
  truncated: z.boolean(),
});
export type ScreenReaderReading = z.infer<typeof screenReaderReadingSchema>;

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
  /** Só para o auditor; `null` em coleta anterior ao teste ou na visão pública. */
  highContrast: highContrastSchema.nullable(),
  /** Endereço da lista do que passou (`GET /pages/:id/passes`); `null` sem página avaliada. */
  passesUrl: z.string().nullable(),
  /** Leitura simulada de leitor de tela (`GET /pages/:id/screen-reader`); `null` sem ela. */
  screenReaderUrl: z.string().nullable(),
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
