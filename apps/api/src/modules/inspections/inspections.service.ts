import {
  type AssistiveCheck,
  type assistiveCheckInputSchema,
  assistiveCheckKinds,
  canBeFalsePositive,
  type AssistiveCheckKind,
  type CollectionScope,
  type createTargetTaskSchema,
  type findingValidationSchema,
  type IncompleteRule,
  type InspectionFindings,
  type InspectionIncomplete,
  type InspectionPortal,
  type InspectionProblem,
  type InspectionSummary,
  isTemplateProblem,
  type TargetTask,
  type TaskInspection,
  type taskInspectionInputSchema,
} from '@auditoria-rf/contracts';
import type { z } from 'zod';
import type { AxeResults } from 'axe-core';
import { criteriaFromTags, selectorOf } from '../../infra/auditor/axe-mapping.js';
import { incompleteReason, ruleTexts } from '../../infra/auditor/rule-texts.js';
import type { SnapshotStorage } from '../../infra/storage/snapshot-storage.js';
import { AppError, NotFoundError } from '../../shared/errors.js';
import type { InspectionsRepository } from './inspections.repository.js';
import { findingExample } from '../findings/finding-example.js';

type ValidationInput = z.output<typeof findingValidationSchema>;
type TaskInput = z.output<typeof taskInspectionInputSchema>;
type AssistiveInput = z.output<typeof assistiveCheckInputSchema>;
type NewTask = z.output<typeof createTargetTaskSchema>;

const FINISHED = ['completed', 'partial'];

/**
 * Camada manual (seção 3.4; ADR 0008): subamostra escolhida pelo auditor, validação por problema
 * distinto (fingerprint), tarefas-alvo e verificação assistiva, sempre um portal por vez.
 */
const MAX_INCOMPLETE_NODES = 30;
const MAX_INCOMPLETE_SNIPPET = 500;

export function createInspectionsService(
  repo: InspectionsRepository,
  { now = () => new Date(), storage }: { now?: () => Date; storage?: SnapshotStorage } = {},
) {
  const finishedCollection = (id: number) => {
    const collection = repo.collection(id);
    if (!collection) throw new NotFoundError('Coleta não encontrada.');
    if (!FINISHED.includes(collection.status)) {
      throw new AppError(
        409,
        'COLLECTION_NOT_FINISHED',
        'A inspeção manual começa depois que a coleta termina.',
      );
    }
    return { ...collection, scope: collection.scopeJson as CollectionScope };
  };

  const evaluatedInstitutions = (collectionId: number) => {
    const pages = repo.pagesOf(collectionId);
    return new Set(pages.filter((p) => p.status === 'done').map((p) => p.institutionId));
  };

  const requireInSample = (collectionId: number, institutionId: number) => {
    if (!repo.sampleIds(collectionId).includes(institutionId)) {
      throw new AppError(
        409,
        'NOT_IN_SAMPLE',
        'O portal não está na subamostra da inspeção manual desta coleta.',
      );
    }
  };

  /** Problemas distintos do portal na coleta, com validação e marcação de template. */
  const problemsOf = (collectionId: number, institutionId: number) => {
    const pages = repo.pagesOf(collectionId, institutionId).filter((p) => p.status === 'done');
    const evaluatedIds = new Set(pages.map((p) => p.id));
    const rows = repo
      .findingsOf(collectionId, institutionId)
      .filter((f) => evaluatedIds.has(f.collectionPageId));
    const byFingerprint = new Map<string, typeof rows>();
    for (const row of rows)
      byFingerprint.set(row.fingerprint, [...(byFingerprint.get(row.fingerprint) ?? []), row]);

    const problems = [...byFingerprint.values()].map((group) => {
      const first = group[0] as (typeof rows)[number];
      const pageIds = new Set(group.map((f) => f.collectionPageId));
      const template = isTemplateProblem(pageIds.size, pages.length);
      const problem: InspectionProblem = {
        findingId: first.id,
        fingerprint: first.fingerprint,
        ruleId: first.ruleId,
        ...ruleTexts(first.ruleId, first.help),
        helpUrl: first.helpUrl,
        wcagCriteria: first.wcagCriteria,
        principle: first.principle,
        severity: first.severity,
        template,
        pages: pageIds.size,
        occurrences: group.length,
        validation: first.validation,
        validationNote: first.validationNote,
        validatedInBatch: first.validatedInBatch,
        validatedAutomatically: first.validatedAutomatically,
        example: findingExample(first),
      };
      return { problem, firstPageId: first.collectionPageId };
    });
    return { pages, problems };
  };

  const countValidations = (problems: InspectionProblem[]) => ({
    problems: problems.length,
    confirmed: problems.filter((p) => p.validation === 'confirmed').length,
    falsePositive: problems.filter((p) => p.validation === 'false_positive').length,
    pending: problems.filter((p) => p.validation === 'pending').length,
  });

  const tasksFor = (scope: CollectionScope) => repo.activeTasks(scope.functions);

  /**
   * Página da verificação assistiva (ADR 0028): só a inicial, onde estão o cabeçalho, o menu e o
   * rodapé de todo o portal. Sem a inicial avaliada, a primeira página avaliada. Registros feitos
   * antes em outras páginas ficam no banco, fora das contagens.
   */
  const assistivePages = <P extends { status: string; functionKey: string | null }>(pages: P[]) => {
    const done = pages.filter((p) => p.status === 'done');
    const page = done.find((p) => p.functionKey === 'home') ?? done[0];
    return page ? [page] : [];
  };

  const portalOf = (
    collectionId: number,
    scope: CollectionScope,
    institution: { id: number; acronym: string; name: string; domain: string },
  ): InspectionPortal => {
    const { pages, problems } = problemsOf(collectionId, institution.id);
    const findings = countValidations(problems.map((p) => p.problem));
    const tasks = tasksFor(scope);
    const inspections = repo.taskInspectionsOf(collectionId, institution.id);
    const tasksDone = tasks.filter((t) => inspections.some((i) => i.taskId === t.id)).length;
    const assistivePagesOf = assistivePages(pages);
    const checks = repo.assistiveChecksOf(assistivePagesOf.map((p) => p.id));
    const pagesDone = assistivePagesOf.filter((page) =>
      assistiveCheckKinds.every((kind) =>
        checks.some(
          (c) => c.collectionPageId === page.id && c.kind === kind && c.state !== 'pending',
        ),
      ),
    ).length;

    const started = findings.pending < findings.problems || tasksDone > 0 || checks.length > 0;
    const done =
      findings.pending === 0 && tasksDone === tasks.length && pagesDone === assistivePagesOf.length;
    return {
      institutionId: institution.id,
      acronym: institution.acronym,
      name: institution.name,
      domain: institution.domain,
      pagesEvaluated: pages.length,
      findings,
      tasks: { done: tasksDone, total: tasks.length },
      assistive: { done: pagesDone, total: assistivePagesOf.length },
      status: done ? 'done' : started ? 'in_progress' : 'not_started',
    };
  };

  const toTask = (t: ReturnType<InspectionsRepository['allTasks']>[number]): TargetTask => ({
    id: t.id,
    title: t.title,
    description: t.description,
    functionKey: t.functionKey,
    active: t.active,
  });

  return {
    /** Situação do portal na camada manual de uma coleta; `null` se não está na subamostra. */
    portalStatus(collectionId: number, institutionId: number): InspectionPortal | null {
      const collection = repo.collection(collectionId);
      if (!collection || !FINISHED.includes(collection.status)) return null;
      if (!repo.sampleIds(collectionId).includes(institutionId)) return null;
      const [institution] = repo.institutionsByIds([institutionId]);
      if (!institution) return null;
      return portalOf(collectionId, collection.scopeJson as CollectionScope, institution);
    },

    /** Achados da camada manual: tarefas com dificuldade ou interrompidas e barreiras assistivas. */
    manualFindings(collectionId: number, institutionId: number) {
      const tasks = repo.allTasks();
      const taskFindings = repo
        .taskInspectionsOf(collectionId, institutionId)
        .filter((i) => i.result !== 'completed')
        .map((i) => {
          const task = tasks.find((t) => t.id === i.taskId);
          const inspection = toInspection(i);
          return {
            taskTitle: task?.title ?? '',
            taskDescription: task?.description ?? '',
            result: inspection.result,
            heuristic: inspection.heuristic,
            severity: inspection.severity,
            interactions: inspection.interactions,
            durationSeconds: inspection.durationSeconds,
            path: inspection.path,
            note: inspection.note,
          };
        });
      const pages = assistivePages(repo.pagesOf(collectionId, institutionId));
      const barriers = repo
        .assistiveChecksOf(pages.map((p) => p.id))
        .filter((c) => c.state === 'barrier')
        .map((c) => ({
          pageUrl: pages.find((p) => p.id === c.collectionPageId)?.url ?? '',
          kind: c.kind,
          severity: c.severity,
          note: c.note,
        }));
      return { tasks: taskFindings, barriers };
    },

    summary(collectionId: number): InspectionSummary {
      const collection = finishedCollection(collectionId);
      const evaluated = evaluatedInstitutions(collectionId);
      const inScope = repo.institutionsByIds(collection.scope.institutionIds);
      const sampleIds = repo.sampleIds(collectionId);
      return {
        collection: {
          id: collection.id,
          finishedAt: collection.finishedAt?.toISOString() ?? null,
          status: collection.status,
        },
        sample: inScope
          .filter((i) => sampleIds.includes(i.id) && evaluated.has(i.id))
          .map((i) => portalOf(collectionId, collection.scope, i)),
        candidates: inScope
          .filter((i) => evaluated.has(i.id) && !sampleIds.includes(i.id))
          .map((i) => ({ institutionId: i.id, acronym: i.acronym, name: i.name })),
        withoutData: inScope
          .filter((i) => !evaluated.has(i.id))
          .map((i) => ({ institutionId: i.id, acronym: i.acronym })),
      };
    },

    /** Define a subamostra: só portais avaliados nesta coleta. */
    setSample(collectionId: number, institutionIds: number[], selectedBy: number) {
      const collection = finishedCollection(collectionId);
      const evaluated = evaluatedInstitutions(collectionId);
      const invalid = institutionIds.filter(
        (id) => !collection.scope.institutionIds.includes(id) || !evaluated.has(id),
      );
      if (invalid.length > 0) {
        throw new AppError(
          422,
          'NOT_EVALUATED',
          'Só portais avaliados nesta coleta entram na subamostra.',
          {
            institutionIds: invalid,
          },
        );
      }
      repo.setSample(collectionId, institutionIds, selectedBy);
    },

    findings(collectionId: number, institutionId: number): InspectionFindings {
      finishedCollection(collectionId);
      requireInSample(collectionId, institutionId);
      const { pages, problems: all } = problemsOf(collectionId, institutionId);
      // Regras objetivas já confirmadas pelo sistema não entram na lista a validar (ADR 0026).
      const problems = all.filter((p) => !p.problem.validatedAutomatically);
      const template = problems.filter((p) => p.problem.template).map((p) => p.problem);
      const groups: InspectionFindings['groups'] = [];
      if (template.length > 0) groups.push({ kind: 'template', page: null, problems: template });
      for (const page of pages) {
        const own = problems
          .filter((p) => !p.problem.template && p.firstPageId === page.id)
          .map((p) => p.problem);
        if (own.length > 0) {
          groups.push({
            kind: 'page',
            page: { id: page.id, url: page.url, functionKey: page.functionKey },
            problems: own,
          });
        }
      }
      return {
        counts: {
          ...countValidations(problems.map((p) => p.problem)),
          automatic: all.length - problems.length,
        },
        groups,
      };
    },

    /**
     * Verificações que o axe não decidiu nas páginas avaliadas do portal, lidas do resultado do
     * axe salvo em disco, por regra e com o motivo em português. Só leitura (item 3 da revisão).
     */
    async incomplete(collectionId: number, institutionId: number): Promise<InspectionIncomplete> {
      finishedCollection(collectionId);
      requireInSample(collectionId, institutionId);
      const pages = repo
        .pagesOf(collectionId, institutionId)
        .filter((p) => p.status === 'done' && p.snapshotPath);
      const byRule = new Map<string, IncompleteRule & { pageIds: Set<number> }>();
      let pagesWithoutResults = 0;
      // As páginas são lidas em paralelo; a ordem da lista continua a das páginas.
      const loaded = await Promise.all(
        pages.map(async (page) => {
          try {
            if (!storage) throw new Error('sem armazenamento');
            const results = JSON.parse(
              await storage.read(storage.resultsPathFor(page.snapshotPath as string)),
            ) as Pick<AxeResults, 'incomplete'>;
            return { page, results };
          } catch {
            return { page, results: null };
          }
        }),
      );
      for (const { page, results } of loaded) {
        if (!results) {
          pagesWithoutResults++;
          continue;
        }
        for (const rule of results.incomplete) {
          const entry = byRule.get(rule.id) ?? {
            ruleId: rule.id,
            title: ruleTexts(rule.id, rule.help).title,
            helpUrl: rule.helpUrl,
            wcagCriteria: criteriaFromTags(rule.tags).join(', '),
            nodesTotal: 0,
            pages: 0,
            nodes: [],
            pageIds: new Set<number>(),
          };
          entry.pageIds.add(page.id);
          entry.nodesTotal += rule.nodes.length;
          for (const node of rule.nodes) {
            if (entry.nodes.length >= MAX_INCOMPLETE_NODES) break;
            entry.nodes.push({
              pageUrl: page.url,
              functionKey: page.functionKey,
              selector: selectorOf(node.target),
              htmlSnippet:
                node.html.length > MAX_INCOMPLETE_SNIPPET
                  ? `${node.html.slice(0, MAX_INCOMPLETE_SNIPPET)}…`
                  : node.html,
              reason: incompleteReason(node),
            });
          }
          byRule.set(rule.id, entry);
        }
      }
      const rules = [...byRule.values()]
        .map(({ pageIds, ...rule }) => ({ ...rule, pages: pageIds.size }))
        .sort((a, b) => b.nodesTotal - a.nodesTotal || a.ruleId.localeCompare(b.ruleId));
      return { rules, pagesWithoutResults };
    },

    /** Confirma ou descarta um problema (todos os achados com o mesmo fingerprint na coleta). */
    validate(findingId: number, input: ValidationInput, userId: number) {
      const finding = repo.findingWithCollection(findingId);
      if (!finding) throw new NotFoundError('Achado não encontrado.');
      finishedCollection(finding.collectionId);
      requireInSample(finding.collectionId, finding.institutionId);
      // Falso positivo nunca é apagado: fica registrado com a justificativa.
      if (finding.validation === 'false_positive') {
        throw new AppError(
          409,
          'FALSE_POSITIVE_FINAL',
          'Falso positivo já registrado não pode ser alterado.',
        );
      }
      // Regra objetiva: o axe só reprova o que falta no código; não cabe falso positivo (ADR 0025).
      if (input.validation === 'false_positive' && !canBeFalsePositive(finding.ruleId)) {
        throw new AppError(
          422,
          'OBJECTIVE_RULE',
          'Esta regra confere só o código da página (atributo ausente ou inválido, nome vazio): o resultado não depende de interpretação, por isso não pode ser marcado como falso positivo.',
          { ruleId: finding.ruleId },
        );
      }
      repo.validateProblem(finding.collectionId, finding.fingerprint, {
        validation: input.validation,
        validationNote: input.note && input.note.length > 0 ? input.note : null,
        validatedBy: userId,
        validatedAt: now(),
        validatedInBatch: false,
      });
      return repo.findingWithCollection(findingId);
    },

    /**
     * Confirma de uma vez os problemas ainda pendentes de uma regra no portal. Só confirma: falso
     * positivo continua um a um, com justificativa. Fica marcado como "em lote" (ADR 0019).
     */
    validateRule(collectionId: number, institutionId: number, ruleId: string, userId: number) {
      finishedCollection(collectionId);
      requireInSample(collectionId, institutionId);
      const pending = problemsOf(collectionId, institutionId).problems.filter(
        ({ problem }) => problem.ruleId === ruleId && problem.validation === 'pending',
      );
      const at = now();
      for (const { problem } of pending) {
        repo.validateProblem(collectionId, problem.fingerprint, {
          validation: 'confirmed',
          validationNote: null,
          validatedBy: userId,
          validatedAt: at,
          validatedInBatch: true,
        });
      }
      return { confirmed: pending.length };
    },

    listTasks: () => repo.allTasks().map(toTask),

    createTask(input: NewTask): TargetTask {
      const functionId = repo.functionId(input.functionKey);
      if (functionId === undefined)
        throw new AppError(422, 'UNKNOWN_FUNCTION', 'Função desconhecida.');
      const created = repo.insertTask({
        title: input.title,
        description: input.description,
        functionId,
      });
      return { ...toTask({ ...created, functionKey: input.functionKey }) };
    },

    tasks(collectionId: number, institutionId: number) {
      const collection = finishedCollection(collectionId);
      requireInSample(collectionId, institutionId);
      const inspections = repo.taskInspectionsOf(collectionId, institutionId);
      const { pages } = problemsOf(collectionId, institutionId);
      return tasksFor(collection.scope).map((task) => {
        const inspection = inspections.find((i) => i.taskId === task.id);
        return {
          task: toTask(task),
          inspection: inspection ? toInspection(inspection) : null,
          targetUrl: pages.find((p) => p.functionKey === task.functionKey)?.url ?? null,
        };
      });
    },

    /** Página inicial do portal, onde a gravação de uma tarefa-alvo começa (ADR 0027). */
    taskStartUrl(collectionId: number, institutionId: number, taskId: number) {
      const collection = finishedCollection(collectionId);
      requireInSample(collectionId, institutionId);
      if (!tasksFor(collection.scope).some((t) => t.id === taskId)) {
        throw new AppError(422, 'TASK_NOT_IN_SCOPE', 'Tarefa fora do escopo desta coleta.');
      }
      const [institution] = repo.institutionsByIds([institutionId]);
      if (!institution) throw new AppError(404, 'NOT_FOUND', 'Instituição não encontrada.');
      return `https://${institution.domain}`;
    },

    saveTaskInspection(input: TaskInput, inspectorId: number): TaskInspection {
      const collection = finishedCollection(input.collectionId);
      requireInSample(input.collectionId, input.institutionId);
      if (!tasksFor(collection.scope).some((t) => t.id === input.taskId)) {
        throw new AppError(
          422,
          'TASK_NOT_IN_SCOPE',
          'A tarefa não pertence às funções desta coleta.',
        );
      }
      const completed = input.result === 'completed';
      const saved = repo.upsertTaskInspection({
        collectionId: input.collectionId,
        institutionId: input.institutionId,
        taskId: input.taskId,
        result: input.result,
        interactions: input.interactions,
        durationSeconds: input.durationSeconds,
        depth: input.depth,
        pathJson: input.path,
        heuristic: completed ? null : (input.heuristic ?? null),
        severity: completed ? null : (input.severity ?? null),
        note: input.note,
        inspectorId,
        createdAt: now(),
      });
      return toInspection(saved);
    },

    assistive(collectionId: number, institutionId: number) {
      finishedCollection(collectionId);
      requireInSample(collectionId, institutionId);
      const pages = assistivePages(repo.pagesOf(collectionId, institutionId));
      const checks = repo.assistiveChecksOf(pages.map((p) => p.id));
      return pages.map((page) => ({
        id: page.id,
        url: page.url,
        functionKey: page.functionKey,
        checks: assistiveCheckKinds.map((kind): AssistiveCheck => {
          const check = checks.find((c) => c.collectionPageId === page.id && c.kind === kind);
          return {
            kind,
            state: check?.state ?? 'pending',
            severity: check?.severity ?? null,
            note: check?.note ?? null,
          };
        }),
      }));
    },

    saveAssistiveCheck(
      pageId: number,
      kind: AssistiveCheckKind,
      input: AssistiveInput,
      inspectorId: number,
    ): AssistiveCheck {
      const page = repo.pageWithCollection(pageId);
      if (!page || page.status !== 'done')
        throw new NotFoundError('Página avaliada não encontrada.');
      finishedCollection(page.collectionId);
      requireInSample(page.collectionId, page.institutionId);
      const target = assistivePages(repo.pagesOf(page.collectionId, page.institutionId))[0];
      if (target?.id !== pageId) {
        throw new AppError(
          409,
          'NOT_ASSISTIVE_PAGE',
          'A verificação assistiva é feita só na página inicial do portal.',
        );
      }
      const barrier = input.state === 'barrier';
      const saved = repo.upsertAssistiveCheck({
        collectionPageId: pageId,
        kind,
        state: input.state,
        severity: barrier ? (input.severity ?? null) : null,
        note: input.note && input.note.length > 0 ? input.note : null,
        inspectorId,
      });
      return { kind: saved.kind, state: saved.state, severity: saved.severity, note: saved.note };
    },
  };
}

function toInspection(row: {
  id: number;
  taskId: number;
  result: TaskInspection['result'];
  interactions: number;
  durationSeconds: number;
  depth: number;
  pathJson: unknown;
  heuristic: TaskInspection['heuristic'];
  severity: TaskInspection['severity'];
  note: string;
  createdAt: Date;
}): TaskInspection {
  return {
    id: row.id,
    taskId: row.taskId,
    result: row.result,
    interactions: row.interactions,
    durationSeconds: row.durationSeconds,
    depth: row.depth,
    path: Array.isArray(row.pathJson) ? (row.pathJson as string[]) : [],
    heuristic: row.heuristic,
    severity: row.severity,
    note: row.note,
    createdAt: row.createdAt.toISOString(),
  };
}

export type InspectionsService = ReturnType<typeof createInspectionsService>;
