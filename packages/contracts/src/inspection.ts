import { z } from 'zod';
import {
  assistiveCheckKinds,
  assistiveCheckStates,
  findingValidations,
  heuristics,
  pageFunctionKeys,
  severities,
  taskResults,
  wcagPrinciples,
} from './domain.js';
import { findingExampleSchema } from './findings.js';

// Camada manual (seção 3.4 do plano; ADR 0008).

/** Critério de interrupção da tarefa-alvo: o que vier primeiro (decisão com o autor). */
export const TASK_LIMITS = { maxSeconds: 300, maxInteractions: 15 } as const;

export const heuristicLabels: Record<(typeof heuristics)[number], string> = {
  H1: 'H1 — visibilidade do status',
  H2: 'H2 — correspondência com o mundo real',
  H3: 'H3 — controle e liberdade',
  H4: 'H4 — consistência e padronização',
  H6: 'H6 — reconhecer em vez de lembrar',
  H5: 'H5 — prevenção de erros',
  H7: 'H7 — flexibilidade e eficiência',
  H8: 'H8 — estética e design minimalista',
  H9: 'H9 — ajudar a reconhecer e corrigir erros',
  H10: 'H10 — ajuda e documentação',
  ABSENT: 'Informação ausente no portal',
  BROKEN: 'Link quebrado ou página fora do ar',
  OUTDATED: 'Informação desatualizada',
};

/** Explicação curta e exemplo de portal para cada motivo, mostrados ao escolher. */
export const heuristicHelp: Record<(typeof heuristics)[number], { help: string; example: string }> =
  {
    H1: {
      help: 'O site não mostra onde você está nem o que aconteceu depois de um clique.',
      example: 'Nenhum item do menu fica destacado e não há trilha "Início › Ensino › Cursos".',
    },
    H2: {
      help: 'O site usa termos da instituição, não os de quem procura.',
      example: 'O contato está em "Fale com a DICOM"; o edital, em "PROEN — Processos".',
    },
    H3: {
      help: 'É difícil voltar atrás ou sair de onde você entrou.',
      example: 'O link abre um sistema externo sem caminho de volta, ou um banner não fecha.',
    },
    H4: {
      help: 'A mesma coisa tem nome, lugar ou aparência diferente em cada página.',
      example: '"Contato" no topo e "Fale conosco" no rodapé levam a páginas diferentes.',
    },
    H6: {
      help: 'O que você procura não está à vista: é preciso adivinhar ou lembrar onde fica.',
      example: 'O horário da biblioteca só aparece num submenu de terceiro nível ou no rodapé.',
    },
    H5: {
      help: 'O site deixa você errar quando poderia evitar o erro.',
      example: 'Dois links "Inscrições" lado a lado, um deles para o edital do ano passado.',
    },
    H7: {
      help: 'Não há atalho para o que é muito procurado; todo mundo faz o caminho longo.',
      example: 'Nada de "Acesso rápido" ou busca que funcione: só menus em cascata.',
    },
    H8: {
      help: 'Excesso de elementos esconde o que importa (poluição visual).',
      example: 'Página inicial com dezenas de banners e links do mesmo tamanho, sem destaque.',
    },
    H9: {
      help: 'Quando algo dá errado, o site não explica nem ajuda a seguir.',
      example: 'A busca sem resultados só diz "0 resultados", sem sugestão nem outro caminho.',
    },
    H10: {
      help: 'Falta ajuda ou orientação onde seria necessária.',
      example: 'O edital fala em "SUAP" sem explicar o que é nem como acessar.',
    },
    ABSENT: {
      help: 'A informação não existe no portal (não é problema de usabilidade). Confirme depois, fora do tempo, pela busca do portal e por site: no Google.',
      example: 'Nenhuma página do portal informa o horário da biblioteca.',
    },
    BROKEN: {
      help: 'O caminho existe, mas termina em erro: página 404, em branco ou sistema fora do ar.',
      example: 'O menu "Biblioteca" leva a uma página "Não encontrada".',
    },
    OUTDATED: {
      help: 'Você achou, mas a informação está vencida e não serve para hoje.',
      example: 'A página de horários mostra o horário de 2019.',
    },
  };

export const assistiveCheckTexts: Record<
  (typeof assistiveCheckKinds)[number],
  { title: string; description: string; nature: string }
> = {
  keyboard: {
    title: 'Navegação apenas por teclado',
    description:
      'Percorrer a página com Tab e Enter, sem mouse, verificando se todo elemento interativo é alcançável e se o foco é visível.',
    nature: 'Barreira de natureza motora',
  },
  screen_reader: {
    title: 'Leitor de tela (NVDA)',
    description:
      'Ouvir a página, conferindo ordem de leitura, rótulos de formulário e qualidade dos textos alternativos.',
    nature: 'Barreira de natureza visual',
  },
  zoom_200: {
    title: 'Ampliação a 200%',
    description:
      'Ampliar o conteúdo e verificar se o texto continua legível e se a página permanece utilizável, sem rolagem horizontal.',
    nature: 'Barreira de natureza baixa visão',
  },
  captions: {
    title: 'Legendas e alternativas em texto',
    description: 'Checar se vídeos e áudios da página oferecem legenda ou transcrição.',
    nature: 'Barreira de natureza auditiva',
  },
  contrast: {
    title: 'Contraste e legibilidade',
    description: 'Conferir o contraste de textos e componentes com ferramenta de verificação.',
    nature: 'Barreira de natureza baixa visão',
  },
};

// Subamostra ------------------------------------------------------------------

export const inspectionSampleUpdateSchema = z.object({
  institutionIds: z
    .array(z.number().int().positive())
    .max(100)
    .transform((ids) => [...new Set(ids)]),
});

const progressCountsSchema = z.object({ done: z.number().int(), total: z.number().int() });

export const inspectionPortalSchema = z.object({
  institutionId: z.number().int(),
  acronym: z.string(),
  name: z.string(),
  domain: z.string(),
  pagesEvaluated: z.number().int(),
  findings: z.object({
    problems: z.number().int(),
    confirmed: z.number().int(),
    falsePositive: z.number().int(),
    pending: z.number().int(),
  }),
  tasks: progressCountsSchema,
  /** Páginas com as cinco verificações registradas. */
  assistive: progressCountsSchema,
  status: z.enum(['not_started', 'in_progress', 'done']),
});
export type InspectionPortal = z.infer<typeof inspectionPortalSchema>;

export const inspectionSummarySchema = z.object({
  collection: z.object({
    id: z.number().int(),
    finishedAt: z.string().nullable(),
    status: z.string(),
  }),
  sample: z.array(inspectionPortalSchema),
  /** Avaliados na coleta, fora da subamostra (podem ser incluídos). */
  candidates: z.array(
    z.object({ institutionId: z.number().int(), acronym: z.string(), name: z.string() }),
  ),
  /** Sem dado na coleta: não entram na inspeção. */
  withoutData: z.array(z.object({ institutionId: z.number().int(), acronym: z.string() })),
});
export type InspectionSummary = z.infer<typeof inspectionSummarySchema>;

// Validação dos achados --------------------------------------------------------

export const findingValidationSchema = z
  .object({
    validation: z.enum(['confirmed', 'false_positive']),
    note: z.string().trim().max(1000).optional(),
  })
  .refine((v) => v.validation !== 'false_positive' || (v.note?.length ?? 0) >= 10, {
    message: 'Explique por que é um falso positivo (ao menos 10 caracteres).',
    path: ['note'],
  });
export type FindingValidationInput = z.input<typeof findingValidationSchema>;

/** Confirmação em lote: todos os problemas pendentes de uma regra no portal (ADR 0019). */
export const ruleBatchValidationSchema = z.object({ ruleId: z.string().trim().min(1).max(100) });
export type RuleBatchValidationInput = z.input<typeof ruleBatchValidationSchema>;
export const ruleBatchValidationResultSchema = z.object({ confirmed: z.number().int() });

export const inspectionProblemSchema = z.object({
  /** Achado representante: a validação vale para todos com o mesmo fingerprint na coleta. */
  findingId: z.number().int(),
  fingerprint: z.string(),
  ruleId: z.string(),
  title: z.string(),
  description: z.string(),
  helpUrl: z.string(),
  wcagCriteria: z.string(),
  principle: z.enum(wcagPrinciples),
  severity: z.enum(severities),
  template: z.boolean(),
  pages: z.number().int(),
  occurrences: z.number().int(),
  validation: z.enum(findingValidations),
  validationNote: z.string().nullable(),
  /** Confirmado em lote, sem abrir o cartão (ADR 0019). */
  validatedInBatch: z.boolean(),
  /** Regra objetiva confirmada pelo sistema na coleta, sem validação manual (ADR 0026). */
  validatedAutomatically: z.boolean(),
  example: findingExampleSchema,
});
export type InspectionProblem = z.infer<typeof inspectionProblemSchema>;

/**
 * Verificações que o axe não decidiu (`incomplete`, ex.: contraste sobre imagem de fundo): ficam
 * fora da nota (seção 3.3) e pedem olhar humano. Só leitura: a decisão do auditor sobre elas não é
 * registrada.
 */
export const incompleteRuleSchema = z.object({
  ruleId: z.string(),
  title: z.string(),
  helpUrl: z.string(),
  wcagCriteria: z.string(),
  /** Elementos não decididos, somando as páginas. */
  nodesTotal: z.number().int(),
  pages: z.number().int(),
  /** Até 30 elementos por regra, com o motivo em português. */
  nodes: z.array(
    z.object({
      pageUrl: z.string(),
      functionKey: z.enum(pageFunctionKeys).nullable(),
      selector: z.string(),
      htmlSnippet: z.string(),
      reason: z.string(),
    }),
  ),
});
export type IncompleteRule = z.infer<typeof incompleteRuleSchema>;

export const inspectionIncompleteSchema = z.object({
  rules: z.array(incompleteRuleSchema),
  /** Páginas avaliadas sem o resultado do axe em disco: ficam de fora da lista. */
  pagesWithoutResults: z.number().int(),
});
export type InspectionIncomplete = z.infer<typeof inspectionIncompleteSchema>;

export const inspectionFindingsSchema = z.object({
  counts: z.object({
    problems: z.number().int(),
    confirmed: z.number().int(),
    falsePositive: z.number().int(),
    pending: z.number().int(),
    /** Confirmados automaticamente (regras objetivas): ficam fora da lista a validar. */
    automatic: z.number().int(),
  }),
  groups: z.array(
    z.object({
      kind: z.enum(['template', 'page']),
      page: z
        .object({
          id: z.number().int(),
          url: z.string(),
          functionKey: z.enum(pageFunctionKeys).nullable(),
        })
        .nullable(),
      problems: z.array(inspectionProblemSchema),
    }),
  ),
});
export type InspectionFindings = z.infer<typeof inspectionFindingsSchema>;

// Tarefas-alvo ----------------------------------------------------------------

export const targetTaskSchema = z.object({
  id: z.number().int(),
  title: z.string(),
  description: z.string(),
  functionKey: z.enum(pageFunctionKeys),
  active: z.boolean(),
});
export type TargetTask = z.infer<typeof targetTaskSchema>;

export const createTargetTaskSchema = z.object({
  title: z.string().trim().min(3).max(120),
  description: z.string().trim().min(10).max(500),
  functionKey: z.enum(pageFunctionKeys),
});

export const taskInspectionInputSchema = z
  .object({
    collectionId: z.number().int().positive(),
    institutionId: z.number().int().positive(),
    taskId: z.number().int().positive(),
    result: z.enum(taskResults),
    interactions: z.number().int().min(0).max(999),
    durationSeconds: z
      .number()
      .int()
      .min(0)
      .max(24 * 3600),
    depth: z.number().int().min(0).max(50),
    path: z.array(z.string().trim().min(1).max(200)).max(50),
    heuristic: z.enum(heuristics).nullable().optional(),
    severity: z.enum(severities).nullable().optional(),
    note: z.string().trim().max(2000).default(''),
  })
  .refine((v) => v.result === 'completed' || (v.heuristic && v.severity), {
    message: 'Tarefa com dificuldade ou interrompida exige heurística violada e severidade.',
    path: ['heuristic'],
  })
  .refine((v) => v.result === 'completed' || v.note.length >= 3, {
    message: 'Descreva o que dificultou ou impediu a tarefa.',
    path: ['note'],
  })
  // Critério de parada (ADR 0008): passou do limite, a tarefa foi interrompida ali.
  .refine(
    (v) =>
      v.result === 'interrupted' ||
      (v.durationSeconds <= TASK_LIMITS.maxSeconds &&
        v.interactions <= TASK_LIMITS.maxInteractions),
    {
      message: `Acima de ${TASK_LIMITS.maxSeconds / 60} minutos ou ${TASK_LIMITS.maxInteractions} interações a tarefa conta como interrompida.`,
      path: ['result'],
    },
  );
export type TaskInspectionInput = z.input<typeof taskInspectionInputSchema>;

export const taskInspectionSchema = z.object({
  id: z.number().int(),
  taskId: z.number().int(),
  result: z.enum(taskResults),
  interactions: z.number().int(),
  durationSeconds: z.number().int(),
  depth: z.number().int(),
  path: z.array(z.string()),
  heuristic: z.enum(heuristics).nullable(),
  severity: z.enum(severities).nullable(),
  note: z.string(),
  createdAt: z.string(),
});
export type TaskInspection = z.infer<typeof taskInspectionSchema>;

export const portalTasksSchema = z.object({
  tasks: z.array(
    z.object({
      task: targetTaskSchema,
      inspection: taskInspectionSchema.nullable(),
      /** Página da função avaliada nesta coleta: onde a tarefa deve terminar (`null`: sem rota). */
      targetUrl: z.string().nullable(),
    }),
  ),
});

// Verificação assistiva --------------------------------------------------------

export const assistiveCheckInputSchema = z
  .object({
    state: z.enum(assistiveCheckStates),
    severity: z.enum(severities).nullable().optional(),
    note: z.string().trim().max(2000).optional(),
  })
  .refine((v) => v.state !== 'barrier' || (v.severity && (v.note?.length ?? 0) >= 3), {
    message: 'Barreira exige severidade e descrição.',
    path: ['note'],
  });
export type AssistiveCheckInput = z.input<typeof assistiveCheckInputSchema>;

export const assistiveCheckSchema = z.object({
  kind: z.enum(assistiveCheckKinds),
  state: z.enum(assistiveCheckStates),
  severity: z.enum(severities).nullable(),
  note: z.string().nullable(),
});
export type AssistiveCheck = z.infer<typeof assistiveCheckSchema>;

export const portalAssistiveSchema = z.object({
  pages: z.array(
    z.object({
      id: z.number().int(),
      url: z.string(),
      functionKey: z.enum(pageFunctionKeys).nullable(),
      checks: z.array(assistiveCheckSchema),
    }),
  ),
});
