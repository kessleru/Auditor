import {
  inspectionFindingsSchema,
  inspectionIncompleteSchema,
  inspectionSummarySchema,
  portalAssistiveSchema,
  portalTasksSchema,
} from '@auditoria-rf/contracts';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import type { DB } from '../../db/client.js';
import { collectionPages, collections, findings } from '../../db/schema.js';
import { seed } from '../../db/seeds/seed.js';
import { loggedInAgent, testAuditor } from '../../test/auth.js';
import { createSnapshotStorage } from '../../infra/storage/snapshot-storage.js';
import { seedInstitutionWithRoutes, tempDir } from '../../test/collections.js';
import { createTestDatabase } from '../../test/db.js';

let db: DB;
let agent: Awaited<ReturnType<typeof loggedInAgent>>;
let app: ReturnType<typeof createApp>;
let collectionId: number;
let ifa: ReturnType<typeof seedInstitutionWithRoutes>;
let ifb: ReturnType<typeof seedInstitutionWithRoutes>;
let pages: { id: number }[];

function finding(pageId: number, ruleId: string, selector: string) {
  return db
    .insert(findings)
    .values({
      collectionPageId: pageId,
      ruleId,
      wcagCriteria: '1.1.1',
      principle: 'perceivable',
      axeImpact: 'serious',
      severity: 'critical',
      selector,
      htmlSnippet: `<img class="${selector}">`,
      help: 'Images must have alternative text',
      helpUrl: 'https://dequeuniversity.com/rules/axe/4.13/image-alt',
      fingerprint: `${ruleId}|${selector}`,
    })
    .returning()
    .get();
}

beforeEach(async () => {
  db = createTestDatabase();
  seed(db);
  app = createApp({ db, auditor: null, discover: null });
  agent = await loggedInAgent(app, db);

  ifa = seedInstitutionWithRoutes(db, {
    domain: 'if-a.edu.br',
    acronym: 'IFA',
    urls: [
      { url: 'https://if-a.edu.br', functionKey: 'home' },
      { url: 'https://if-a.edu.br/ingresso', functionKey: 'admission' },
    ],
  });
  ifb = seedInstitutionWithRoutes(db, {
    domain: 'if-b.edu.br',
    acronym: 'IFB',
    urls: [{ url: 'https://if-b.edu.br', functionKey: 'home' }],
  });

  const collection = db
    .insert(collections)
    .values({
      status: 'partial',
      scopeJson: {
        institutionIds: [ifa.institution.id, ifb.institution.id],
        functions: ['home', 'admission'],
      },
      createdBy: 1,
      finishedAt: new Date('2026-09-12T12:00:00Z'),
    })
    .returning()
    .get();
  collectionId = collection.id;
  pages = [
    db
      .insert(collectionPages)
      .values({
        collectionId,
        routeId: ifa.routes[0]!.id,
        status: 'done',
        passesCount: 8,
        violationsCount: 2,
        functionId: 1,
      })
      .returning()
      .get(),
    db
      .insert(collectionPages)
      .values({
        collectionId,
        routeId: ifa.routes[1]!.id,
        status: 'done',
        passesCount: 9,
        violationsCount: 1,
        functionId: 2,
      })
      .returning()
      .get(),
    db
      .insert(collectionPages)
      .values({ collectionId, routeId: ifb.routes[0]!.id, status: 'failed' })
      .returning()
      .get(),
  ];
  // Cabeçalho nas duas páginas (template) e um problema só da página inicial.
  finding(pages[0]!.id, 'image-alt', 'header img');
  finding(pages[1]!.id, 'image-alt', 'header img');
  finding(pages[0]!.id, 'target-size', 'main a');
});

const summary = async () =>
  inspectionSummarySchema.parse(
    (await agent.get(`/api/v1/collections/${collectionId}/inspection-summary`)).body,
  );
const selectSample = (ids: number[]) =>
  agent.put(`/api/v1/collections/${collectionId}/inspection-sample`).send({ institutionIds: ids });

describe('subamostra (tela 3.0)', () => {
  it('só coleta terminada; lista candidatos e portais sem dado', async () => {
    db.update(collections).set({ status: 'running' }).where(eq(collections.id, collectionId)).run();
    expect((await agent.get(`/api/v1/collections/${collectionId}/inspection-summary`)).status).toBe(
      409,
    );
    db.update(collections).set({ status: 'partial' }).where(eq(collections.id, collectionId)).run();

    const initial = await summary();
    expect(initial.sample).toEqual([]);
    expect(initial.candidates.map((c) => c.acronym)).toEqual(['IFA']);
    expect(initial.withoutData.map((c) => c.acronym)).toEqual(['IFB']);
  });

  it('o auditor escolhe só portais avaliados', async () => {
    const invalid = await selectSample([ifb.institution.id]);
    expect(invalid.status).toBe(422);
    expect(invalid.body.error.code).toBe('NOT_EVALUATED');

    const ok = await selectSample([ifa.institution.id]);
    expect(ok.status).toBe(200);
    const [portal] = inspectionSummarySchema.parse(ok.body).sample;
    expect(portal).toMatchObject({
      acronym: 'IFA',
      pagesEvaluated: 2,
      findings: { problems: 2, pending: 2, confirmed: 0, falsePositive: 0 },
      tasks: { done: 0, total: 2 },
      assistive: { done: 0, total: 1 },
      status: 'not_started',
    });
  });

  it('exige sessão', async () => {
    expect(
      (await request(app).get(`/api/v1/collections/${collectionId}/inspection-summary`)).status,
    ).toBe(401);
  });
});

describe('validação dos achados (tela 3.3)', () => {
  it('só para portal da subamostra; template primeiro, depois por página', async () => {
    const url = `/api/v1/collections/${collectionId}/institutions/${ifa.institution.id}/findings`;
    expect((await agent.get(url)).body.error.code).toBe('NOT_IN_SAMPLE');
    await selectSample([ifa.institution.id]);

    const result = inspectionFindingsSchema.parse((await agent.get(url)).body);
    expect(result.counts).toEqual({
      problems: 2,
      confirmed: 0,
      falsePositive: 0,
      pending: 2,
      automatic: 0,
    });
    expect(
      result.groups.map((g) => [g.kind, g.page?.url ?? null, g.problems.map((p) => p.ruleId)]),
    ).toEqual([
      ['template', null, ['image-alt']],
      ['page', 'https://if-a.edu.br', ['target-size']],
    ]);
    expect(result.groups[0]!.problems[0]).toMatchObject({
      title: 'Imagens devem ter texto alternativo',
      pages: 2,
      occurrences: 2,
      template: true,
    });
  });

  it('valida o problema inteiro; falso positivo exige justificativa e é definitivo', async () => {
    await selectSample([ifa.institution.id]);
    const url = `/api/v1/collections/${collectionId}/institutions/${ifa.institution.id}/findings`;
    const { groups } = inspectionFindingsSchema.parse((await agent.get(url)).body);
    const template = groups[0]!.problems[0]!;
    const other = groups[1]!.problems[0]!;

    const confirm = await agent
      .patch(`/api/v1/findings/${template.findingId}/validation`)
      .send({ validation: 'confirmed' });
    expect(confirm.status).toBe(200);
    // Os dois achados do mesmo fingerprint ficam confirmados.
    const rows = db
      .select()
      .from(findings)
      .where(eq(findings.fingerprint, 'image-alt|header img'))
      .all();
    expect(rows.map((r) => r.validation)).toEqual(['confirmed', 'confirmed']);
    expect(rows[0]!.validatedBy).toBe(1);

    const short = await agent
      .patch(`/api/v1/findings/${other.findingId}/validation`)
      .send({ validation: 'false_positive', note: 'curta' });
    expect(short.status).toBe(400);
    const fp = await agent.patch(`/api/v1/findings/${other.findingId}/validation`).send({
      validation: 'false_positive',
      note: 'O link tem nome via aria-label no elemento pai.',
    });
    expect(fp.status).toBe(200);
    const final = await agent
      .patch(`/api/v1/findings/${other.findingId}/validation`)
      .send({ validation: 'confirmed' });
    expect(final.status).toBe(409);
    expect(final.body.error.code).toBe('FALSE_POSITIVE_FINAL');

    const after = inspectionFindingsSchema.parse((await agent.get(url)).body);
    expect(after.counts).toEqual({
      problems: 2,
      confirmed: 1,
      falsePositive: 1,
      pending: 0,
      automatic: 0,
    });
    expect(after.groups[1]!.problems[0]!.validationNote).toBe(
      'O link tem nome via aria-label no elemento pai.',
    );
  });

  it('regra objetiva não aceita falso positivo (ADR 0025)', async () => {
    await selectSample([ifa.institution.id]);
    const [img] = db
      .select()
      .from(findings)
      .where(eq(findings.fingerprint, 'image-alt|header img'))
      .all();
    const res = await agent.patch(`/api/v1/findings/${img!.id}/validation`).send({
      validation: 'false_positive',
      note: 'Acho que a imagem tem descrição em outro lugar.',
    });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('OBJECTIVE_RULE');
    expect(db.select().from(findings).where(eq(findings.id, img!.id)).get()!.validation).toBe(
      'pending',
    );
  });

  it('validar um achado do mesmo problema nunca desfaz um falso positivo já registrado', async () => {
    await selectSample([ifa.institution.id]);
    const note = 'O link tem nome via aria-label no elemento pai.';
    const [fpFinding] = db
      .select()
      .from(findings)
      .where(eq(findings.fingerprint, 'target-size|main a'))
      .all();
    await agent
      .patch(`/api/v1/findings/${fpFinding!.id}/validation`)
      .send({ validation: 'false_positive', note });
    // Um achado do mesmo problema ainda pendente (ex.: gravado antes da herança da decisão).
    const late = finding(pages[1]!.id, 'target-size', 'main a');

    const res = await agent
      .patch(`/api/v1/findings/${late.id}/validation`)
      .send({ validation: 'confirmed' });
    expect(res.status).toBe(200);
    const kept = db.select().from(findings).where(eq(findings.id, fpFinding!.id)).get();
    expect(kept).toMatchObject({ validation: 'false_positive', validationNote: note });
  });
});

describe('confirmação em lote por regra (ADR 0019)', () => {
  const batch = (ruleId: string, institutionId = ifa.institution.id) =>
    agent
      .post(`/api/v1/collections/${collectionId}/institutions/${institutionId}/rule-validations`)
      .send({ ruleId });

  it('confirma só os pendentes da regra no portal e marca como em lote', async () => {
    await selectSample([ifa.institution.id]);
    finding(pages[1]!.id, 'image-alt', 'main img');
    // Falso positivo registrado antes da trava das regras objetivas (ADR 0025): continua valendo.
    const note = 'A imagem é decorativa e o axe leu o atributo errado.';
    db.update(findings)
      .set({ validation: 'false_positive', validationNote: note, validatedBy: 1 })
      .where(eq(findings.fingerprint, 'image-alt|main img'))
      .run();

    const res = await batch('image-alt');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ confirmed: 1 });

    const rows = db.select().from(findings).all();
    const byFingerprint = (f: string) => rows.filter((r) => r.fingerprint === f);
    expect(
      byFingerprint('image-alt|header img').map((r) => [r.validation, r.validatedInBatch]),
    ).toEqual([
      ['confirmed', true],
      ['confirmed', true],
    ]);
    // Falso positivo fica como estava; outra regra continua pendente.
    expect(byFingerprint('image-alt|main img')[0]).toMatchObject({
      validation: 'false_positive',
      validationNote: note,
      validatedInBatch: false,
    });
    expect(byFingerprint('target-size|main a')[0]!.validation).toBe('pending');

    const url = `/api/v1/collections/${collectionId}/institutions/${ifa.institution.id}/findings`;
    const { groups } = inspectionFindingsSchema.parse((await agent.get(url)).body);
    expect(groups[0]!.problems[0]!.validatedInBatch).toBe(true);
    // De novo: nada pendente, nada muda.
    expect((await batch('image-alt')).body).toEqual({ confirmed: 0 });
  });

  it('só portal da subamostra, com regra informada', async () => {
    expect((await batch('image-alt')).status).toBe(409);
    await selectSample([ifa.institution.id]);
    expect((await batch('')).status).toBe(400);
  });
});

describe('verificações que o axe não decidiu (incomplete)', () => {
  it('lista por regra, com o motivo em português, a partir do resultado salvo', async () => {
    const snapshots = tempDir();
    try {
      const withFiles = createApp({
        db,
        auditor: null,
        discover: null,
        snapshotsDir: snapshots.dir,
      });
      const storage = createSnapshotStorage(snapshots.dir);
      const node = (target: string, messageKey: string) => ({
        target: [target],
        html: `<p class="${target}">Texto sobre imagem</p>`,
        any: [{ id: 'color-contrast', data: { messageKey } }],
        all: [],
        none: [],
      });
      const incomplete = (nodes: object[]) => [
        {
          id: 'color-contrast',
          help: 'Elements must meet minimum color contrast ratio thresholds',
          helpUrl: 'https://dequeuniversity.com/rules/axe/4.13/color-contrast',
          tags: ['wcag2aa', 'wcag143'],
          nodes,
        },
      ];
      // Página inicial com dois elementos; ingresso com um; a da IFB falhou (sem resultado).
      for (const [page, nodes] of [
        [pages[0]!, [node('banner', 'bgImage'), node('hero', 'bgGradient')]],
        [pages[1]!, [node('banner', 'bgImage')]],
      ] as const) {
        const { snapshotPath } = await storage.save(collectionId, page.id, '<html></html>', {
          incomplete: incomplete([...nodes]),
        });
        db.update(collectionPages)
          .set({ snapshotPath })
          .where(eq(collectionPages.id, page.id))
          .run();
      }
      // O auditor já existe (beforeEach): só entra no app com a pasta de snapshots do teste.
      const auditorAgent = request.agent(withFiles);
      await auditorAgent
        .post('/api/v1/auth/login')
        .send({ email: testAuditor.email, password: testAuditor.password });
      const url = `/api/v1/collections/${collectionId}/institutions/${ifa.institution.id}/incomplete`;
      expect((await auditorAgent.get(url)).body.error.code).toBe('NOT_IN_SAMPLE');
      await auditorAgent
        .put(`/api/v1/collections/${collectionId}/inspection-sample`)
        .send({ institutionIds: [ifa.institution.id] });

      const result = inspectionIncompleteSchema.parse((await auditorAgent.get(url)).body);
      expect(result.pagesWithoutResults).toBe(0);
      expect(result.rules).toHaveLength(1);
      expect(result.rules[0]).toMatchObject({
        ruleId: 'color-contrast',
        title: 'Os elementos devem ter contraste de cor suficiente',
        wcagCriteria: '1.4.3',
        nodesTotal: 3,
        pages: 2,
      });
      expect(result.rules[0]!.nodes.map((n) => [n.functionKey, n.selector, n.reason])).toEqual([
        [
          'home',
          'banner',
          'A cor de fundo do elemento não pôde ser determinada devido a uma imagem de fundo',
        ],
        [
          'home',
          'hero',
          'A cor de fundo do elemento não pôde ser determinada devido a um gradiente de fundo',
        ],
        [
          'admission',
          'banner',
          'A cor de fundo do elemento não pôde ser determinada devido a uma imagem de fundo',
        ],
      ]);
      expect((await request(withFiles).get(url)).status).toBe(401);
    } finally {
      snapshots.cleanup();
    }
  });
});

describe('tarefas-alvo (tela 3.1)', () => {
  it('lista as tarefas das funções da coleta e registra uma por tarefa', async () => {
    await selectSample([ifa.institution.id]);
    const url = `/api/v1/collections/${collectionId}/institutions/${ifa.institution.id}/tasks`;
    const { tasks } = portalTasksSchema.parse((await agent.get(url)).body);
    expect(tasks.map((t) => t.task.functionKey)).toEqual(['home', 'admission']);
    const taskId = tasks[1]!.task.id;
    const base = {
      collectionId,
      institutionId: ifa.institution.id,
      taskId,
      interactions: 9,
      durationSeconds: 252,
      depth: 4,
      path: ['Início', 'Institucional', 'PRAE', 'Editais'],
    };

    const incomplete = await agent
      .post('/api/v1/task-inspections')
      .send({ ...base, result: 'interrupted', note: 'x' });
    expect(incomplete.status).toBe(400);

    const saved = await agent.post('/api/v1/task-inspections').send({
      ...base,
      result: 'interrupted',
      heuristic: 'H2',
      severity: 'moderate',
      note: 'Edital sob a sigla PRAE.',
    });
    expect(saved.status).toBe(200);
    expect(saved.body.inspection).toMatchObject({
      result: 'interrupted',
      heuristic: 'H2',
      path: base.path,
    });

    const redo = await agent
      .post('/api/v1/task-inspections')
      .send({ ...base, result: 'completed', heuristic: 'H1', severity: 'critical' });
    expect(redo.body.inspection).toMatchObject({
      id: saved.body.inspection.id,
      result: 'completed',
      heuristic: null,
      severity: null,
    });

    // Passou do limite (5 min ou 15 interações): só pode ser registrada como interrompida.
    const overLimit = await agent
      .post('/api/v1/task-inspections')
      .send({ ...base, interactions: 16, result: 'completed' });
    expect(overLimit.status).toBe(400);
    expect(JSON.stringify(overLimit.body.error)).toContain('interrompida');

    const after = portalTasksSchema.parse((await agent.get(url)).body);
    expect(after.tasks[1]!.inspection?.result).toBe('completed');
    expect((await summary()).sample[0]).toMatchObject({
      tasks: { done: 1, total: 2 },
      status: 'in_progress',
    });

    const libraryTask = (await agent.get('/api/v1/target-tasks')).body.tasks.find(
      (t: { functionKey: string }) => t.functionKey === 'library',
    );
    const outOfScope = await agent
      .post('/api/v1/task-inspections')
      .send({ ...base, taskId: libraryTask.id, result: 'completed' });
    expect(outOfScope.body.error.code).toBe('TASK_NOT_IN_SCOPE');
  });

  it('cadastra tarefa-alvo nova', async () => {
    const res = await agent.post('/api/v1/target-tasks').send({
      title: 'Calendário acadêmico',
      description: 'Encontrar o calendário acadêmico do semestre.',
      functionKey: 'home',
    });
    expect(res.status).toBe(201);
    expect(res.body.task).toMatchObject({ functionKey: 'home', active: true });
  });
});

describe('verificação assistiva (tela 3.2) e situação do portal', () => {
  it('cinco verificações só na página inicial; barreira exige severidade e descrição; portal concluído', async () => {
    await selectSample([ifa.institution.id]);
    const url = `/api/v1/collections/${collectionId}/institutions/${ifa.institution.id}/assistive-checks`;
    const { pages: list } = portalAssistiveSchema.parse((await agent.get(url)).body);
    // Só a página inicial (ADR 0028).
    expect(list.map((p) => p.id)).toEqual([pages[0]!.id]);
    expect(list[0]!.checks.map((c) => [c.kind, c.state])).toEqual([
      ['keyboard', 'pending'],
      ['screen_reader', 'pending'],
      ['zoom_200', 'pending'],
      ['captions', 'pending'],
      ['contrast', 'pending'],
    ]);

    const bad = await agent
      .put(`/api/v1/assistive-checks/${pages[0]!.id}/keyboard`)
      .send({ state: 'barrier' });
    expect(bad.status).toBe(400);
    const barrier = await agent
      .put(`/api/v1/assistive-checks/${pages[0]!.id}/keyboard`)
      .send({ state: 'barrier', severity: 'critical', note: 'Menu não recebe foco.' });
    expect(barrier.body.check).toMatchObject({ state: 'barrier', severity: 'critical' });
    expect(
      (await agent.put(`/api/v1/assistive-checks/${pages[2]!.id}/keyboard`).send({ state: 'pass' }))
        .status,
    ).toBe(404);
    const other = await agent
      .put(`/api/v1/assistive-checks/${pages[1]!.id}/keyboard`)
      .send({ state: 'pass' });
    expect(other.body.error.code).toBe('NOT_ASSISTIVE_PAGE');

    // Completa tudo: validações, tarefas e verificações.
    const { groups } = inspectionFindingsSchema.parse(
      (
        await agent.get(
          `/api/v1/collections/${collectionId}/institutions/${ifa.institution.id}/findings`,
        )
      ).body,
    );
    for (const g of groups)
      await agent
        .patch(`/api/v1/findings/${g.problems[0]!.findingId}/validation`)
        .send({ validation: 'confirmed' });
    const { tasks } = portalTasksSchema.parse(
      (
        await agent.get(
          `/api/v1/collections/${collectionId}/institutions/${ifa.institution.id}/tasks`,
        )
      ).body,
    );
    for (const t of tasks) {
      await agent.post('/api/v1/task-inspections').send({
        collectionId,
        institutionId: ifa.institution.id,
        taskId: t.task.id,
        result: 'completed',
        interactions: 3,
        durationSeconds: 40,
        depth: 2,
        path: [],
      });
    }
    for (const page of pages.slice(0, 1)) {
      for (const kind of ['keyboard', 'screen_reader', 'zoom_200', 'captions', 'contrast']) {
        await agent
          .put(`/api/v1/assistive-checks/${page.id}/${kind}`)
          .send({ state: kind === 'captions' ? 'not_applicable' : 'pass' });
      }
    }
    expect((await summary()).sample[0]).toMatchObject({
      findings: { pending: 0 },
      tasks: { done: 2, total: 2 },
      assistive: { done: 1, total: 1 },
      status: 'done',
    });
  });
});

describe('gravação da tarefa-alvo (ADR 0027)', () => {
  it('sem tela, recusa com NO_DISPLAY; com tela, abre na página inicial e devolve o estado', async () => {
    await selectSample([ifa.institution.id]);
    const url = `/api/v1/collections/${collectionId}/institutions/${ifa.institution.id}/tasks`;
    const { tasks } = portalTasksSchema.parse((await agent.get(url)).body);
    const body = { collectionId, institutionId: ifa.institution.id, taskId: tasks[0]!.task.id };

    const headless = createApp({
      db,
      auditor: null,
      discover: null,
      recorder: {
        hasDisplay: () => false,
        launch: () => Promise.reject(new Error('não deveria abrir')),
      },
    });
    const noDisplay = await (
      await loggedInAgent(headless, db)
    )
      .post('/api/v1/task-recordings')
      .send(body)
      .expect(409);
    expect(noDisplay.body.error.code).toBe('NO_DISPLAY');

    const opened: string[] = [];
    const recApp = createApp({
      db,
      auditor: null,
      discover: null,
      recorder: {
        hasDisplay: () => true,
        launch: async () => {
          const { chromium } = await import('playwright');
          const browser = await chromium.launch();
          browser.on('disconnected', () => opened.push('closed'));
          // Sem rede nos testes: a página inicial responde aqui mesmo.
          const newContext = browser.newContext.bind(browser);
          browser.newContext = async (options) => {
            const context = await newContext(options);
            await context.route('**/*', (route) => {
              opened.push(route.request().url());
              return route.fulfill({ contentType: 'text/html', body: '<title>Início</title>' });
            });
            return context;
          };
          return browser;
        },
      },
    });
    const recAgent = await loggedInAgent(recApp, db);
    const started = await recAgent.post('/api/v1/task-recordings').send(body).expect(201);
    expect(started.body.recording).toMatchObject({ taskId: body.taskId, running: true });
    expect(opened[0]).toBe('https://if-a.edu.br/');

    const current = await recAgent.get('/api/v1/task-recordings/current').expect(200);
    expect(current.body.recording.path[0].url).toBe('https://if-a.edu.br/');
    const stopped = await recAgent.post('/api/v1/task-recordings/current/stop').expect(200);
    expect(stopped.body.recording).toMatchObject({ running: false, endedReason: 'stopped' });
    expect(opened).toContain('closed');
    await recAgent.delete('/api/v1/task-recordings/current').expect(204);
    expect((await recAgent.get('/api/v1/task-recordings/current')).body.recording).toBeNull();
  });
});
