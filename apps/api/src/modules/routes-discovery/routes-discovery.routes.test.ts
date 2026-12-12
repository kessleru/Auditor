import {
  discoveryListResponseSchema,
  discoveryResponseSchema,
  routeListResponseSchema,
} from '@auditoria-rf/contracts';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import type { DB } from '../../db/client.js';
import { seed } from '../../db/seeds/seed.js';
import { fakeSite, html, links } from '../../infra/crawler/__fixtures__/site.js';
import { discoverRoutes, type DiscoveryResult } from '../../infra/crawler/index.js';
import { loggedInAgent } from '../../test/auth.js';
import { createTestDatabase } from '../../test/db.js';
import { seedInstitutionWithRoutes } from '../../test/collections.js';
import { isTransientDiscoveryFailure, type DiscoverFn } from './discovery.service.js';

const ORIGIN = 'https://www.iftm.edu.br';

/** Portal falso do IFTM, sem sitemap, lido pelo crawler real. */
function iftmSite(extraLinks: string[] = []) {
  return fakeSite({
    'https://iftm.edu.br/robots.txt': { redirect: `${ORIGIN}/robots.txt` },
    [`${ORIGIN}/robots.txt`]: { status: 404, body: '' },
    [`${ORIGIN}/`]: {
      body: html(
        'IFTM',
        links(
          ['/ingresso', 'Ingresso'],
          ['/biblioteca', 'Biblioteca'],
          '/noticias',
          '/suap',
          ...extraLinks,
        ),
      ),
    },
    [`${ORIGIN}/ingresso`]: { body: html('Processo seletivo') },
    [`${ORIGIN}/biblioteca`]: { body: html('Biblioteca') },
    [`${ORIGIN}/noticias`]: { body: html('Notícias') },
    [`${ORIGIN}/suap`]: { redirect: 'https://suap.iftm.edu.br/accounts/login/', status: 302 },
    [`${ORIGIN}/nova`]: { body: html('Página nova') },
  });
}

const crawl =
  (site: ReturnType<typeof fakeSite>): DiscoverFn =>
  (domain, checkUrls, onProgress) =>
    discoverRoutes({
      domain,
      client: site.client,
      robotsAgent: 'AuditoriaRF',
      checkUrls,
      onProgress,
    });

let db: DB;
let discover: DiscoverFn;

beforeEach(() => {
  db = createTestDatabase();
  seed(db); // funções de página + IFTM (id 1)
  discover = crawl(iftmSite());
});

async function setup({ discoveryConcurrency }: { discoveryConcurrency?: number } = {}) {
  const app = createApp({
    db,
    discover: (domain, checkUrls, onProgress) => discover(domain, checkUrls, onProgress),
    discoveryConcurrency,
  });
  const agent = await loggedInAgent(app, db);
  return { app, agent };
}

async function waitForDiscovery(agent: Awaited<ReturnType<typeof setup>>['agent'], id = 1) {
  for (let i = 0; i < 100; i++) {
    const { discovery } = discoveryResponseSchema.parse(
      (await agent.get(`/api/v1/institutions/${id}/discovery`)).body,
    );
    if (discovery.status !== 'queued' && discovery.status !== 'running') return discovery;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error('A descoberta não terminou.');
}

async function waitForStatus(
  agent: Awaited<ReturnType<typeof setup>>['agent'],
  status: string,
  id = 1,
) {
  for (let i = 0; i < 100; i++) {
    const { discovery } = discoveryResponseSchema.parse(
      (await agent.get(`/api/v1/institutions/${id}/discovery`)).body,
    );
    if (discovery.status === status) return discovery;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`A descoberta não chegou a ${status}.`);
}

async function listRoutes(agent: Awaited<ReturnType<typeof setup>>['agent'], query = '') {
  const res = await agent.get(`/api/v1/institutions/1/routes${query}`);
  return routeListResponseSchema.parse(res.body).routes;
}

describe('descoberta de rotas', () => {
  it('exige sessão', async () => {
    const { app } = await setup();
    expect((await request(app).post('/api/v1/institutions/1/discover')).status).toBe(401);
    expect((await request(app).get('/api/v1/institutions/1/routes')).status).toBe(401);
    expect(
      (await request(app).patch('/api/v1/routes/1').send({ status: 'confirmed' })).status,
    ).toBe(401);
  });

  it('roda em segundo plano e grava as rotas como sugestões', async () => {
    const { agent } = await setup();

    const started = await agent.post('/api/v1/institutions/1/discover');
    expect(started.status).toBe(202);
    // Entra na fila e roda em segundo plano: a resposta não espera a descoberta.
    expect(['queued', 'running']).toContain(started.body.discovery.status);
    expect(started.body.discovery.queuedAt).toEqual(expect.any(String));

    const discovery = await waitForDiscovery(agent);
    expect(discovery).toMatchObject({
      status: 'completed',
      error: null,
      summary: { source: 'crawler', origin: ORIGIN, found: 5, created: 5, authenticated: 1 },
    });

    const routes = await listRoutes(agent);
    const byUrl = Object.fromEntries(routes.map((r) => [r.normalizedUrl, r]));
    expect(byUrl[ORIGIN]).toMatchObject({
      functionKey: 'home',
      status: 'suggested',
      source: 'crawler',
    });
    expect(byUrl[`${ORIGIN}/ingresso`]).toMatchObject({
      functionKey: 'admission',
      status: 'suggested',
    });
    expect(byUrl[`${ORIGIN}/biblioteca`]?.functionKey).toBe('library');
    expect(byUrl[`${ORIGIN}/noticias`]?.functionKey).toBeNull();
    // Indícios da descoberta, para ordenar e mostrar as candidatas.
    expect(byUrl[`${ORIGIN}/ingresso`]).toMatchObject({
      title: 'Processo seletivo',
      linkText: 'Ingresso',
    });
    expect(byUrl[`${ORIGIN}/ingresso`]?.relevance).toBeGreaterThan(50);
    expect(byUrl[`${ORIGIN}/noticias`]).toMatchObject({ relevance: null, linkText: 'link' });
    expect(discovery.summary?.withSuggestion).toBe(3);
    expect(byUrl[`${ORIGIN}/suap`]?.status).toBe('authenticated');
    // Nada é confirmado sem o auditor.
    expect(routes.every((r) => r.confirmedAt === null)).toBe(true);
  });

  it('nova descoberta preserva as decisões do auditor e acrescenta só o que é novo', async () => {
    const { agent } = await setup();
    await agent.post('/api/v1/institutions/1/discover');
    await waitForDiscovery(agent);

    const ingresso = (await listRoutes(agent)).find(
      (r) => r.normalizedUrl === `${ORIGIN}/ingresso`,
    );
    await agent
      .patch(`/api/v1/routes/${ingresso?.id}`)
      .send({ status: 'confirmed', functionKey: 'admission' });
    const noticias = (await listRoutes(agent)).find(
      (r) => r.normalizedUrl === `${ORIGIN}/noticias`,
    );
    await agent
      .patch(`/api/v1/routes/${noticias?.id}`)
      .send({ status: 'excluded', exclusionReason: 'Listagem de notícias' });

    discover = crawl(iftmSite(['/nova']));
    await agent.post('/api/v1/institutions/1/discover');
    const second = await waitForDiscovery(agent);
    expect(second.summary).toMatchObject({ found: 6, created: 1 });

    const routes = await listRoutes(agent);
    const byUrl = Object.fromEntries(routes.map((r) => [r.normalizedUrl, r]));
    expect(routes).toHaveLength(6);
    expect(byUrl[`${ORIGIN}/ingresso`]?.status).toBe('confirmed');
    expect(byUrl[`${ORIGIN}/noticias`]).toMatchObject({
      status: 'excluded',
      exclusionReason: 'Listagem de notícias',
    });
    expect(byUrl[`${ORIGIN}/nova`]?.status).toBe('suggested');
  });

  it('mostra o andamento enquanto roda e o limpa ao terminar', async () => {
    let release: (value: DiscoveryResult) => void = () => {};
    let report: Parameters<DiscoverFn>[2];
    discover = (_domain, _checkUrls, onProgress) => {
      report = onProgress;
      return new Promise((resolve) => (release = resolve));
    };
    const { agent } = await setup();

    await agent.post('/api/v1/institutions/1/discover');
    const first = await waitForStatus(agent, 'running');
    expect(first.progress).toEqual({ phase: 'robots', visited: 0, planned: null });
    report?.({ phase: 'pages', visited: 12, planned: 200 });
    const running = await agent.get('/api/v1/institutions/1/discovery');
    expect(running.body.discovery.progress).toEqual({ phase: 'pages', visited: 12, planned: 200 });

    release({
      origin: ORIGIN,
      source: 'crawler',
      robotsTxtFound: false,
      sitemapFiles: [],
      routes: [],
      blockedByRobots: 0,
      failed: 0,
      stoppedEarly: null,
      offDomainHost: null,
      checks: [],
    });
    expect(await waitForDiscovery(agent)).toMatchObject({ status: 'completed', progress: null });
  });

  it('não inicia duas descobertas ao mesmo tempo na mesma instituição', async () => {
    let release: (value: DiscoveryResult) => void = () => {};
    discover = () => new Promise((resolve) => (release = resolve));
    const { agent } = await setup();

    expect((await agent.post('/api/v1/institutions/1/discover')).status).toBe(202);
    const second = await agent.post('/api/v1/institutions/1/discover');
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe('DISCOVERY_RUNNING');

    release({
      origin: ORIGIN,
      source: 'crawler',
      robotsTxtFound: false,
      sitemapFiles: [],
      routes: [],
      blockedByRobots: 0,
      failed: 0,
      stoppedEarly: null,
      offDomainHost: null,
      checks: [],
    });
    expect((await waitForDiscovery(agent)).status).toBe('completed');
  });

  it('registra a falha sem gravar rotas', async () => {
    const forbidden = 'O robots.txt do portal proíbe o acesso da ferramenta à página inicial.';
    discover = async () => {
      throw new Error(forbidden);
    };
    const { agent } = await setup();
    await agent.post('/api/v1/institutions/1/discover');
    const discovery = await waitForDiscovery(agent);
    // Proibição não passa sozinha: nada de nova tentativa automática.
    expect(discovery).toMatchObject({ status: 'failed', error: forbidden, retryAt: null });
    expect(await listRoutes(agent)).toEqual([]);
  });

  it('portal fora do ar volta sozinho para a fila; pedir de novo roda já (ADR 0020)', async () => {
    const down = 'Falha ao acessar https://iftm.edu.br/: o portal não respondeu em 40 s [timeout]';
    let calls = 0;
    discover = async (...args) => {
      calls++;
      if (calls === 1) throw new Error(down);
      return crawl(iftmSite())(...args);
    };
    const { agent } = await setup();
    const before = Date.now();
    await agent.post('/api/v1/institutions/1/discover');
    const scheduled = await waitForStatus(agent, 'queued');
    for (let i = 0; i < 100 && calls === 0; i++) await new Promise((r) => setTimeout(r, 5));
    const again = discoveryResponseSchema.parse(
      (await agent.get('/api/v1/institutions/1/discovery')).body,
    ).discovery;
    expect(again).toMatchObject({ status: 'queued', attempt: 2, error: down });
    const wait = new Date(again.retryAt!).getTime() - before;
    expect(wait).toBeGreaterThanOrEqual(5 * 60_000 - 1000);
    expect(wait).toBeLessThanOrEqual(5 * 60_000 + 5000);
    expect(scheduled.status).toBe('queued');

    // Não espera os 5 minutos: o auditor pede de novo e a tentativa agendada sai já.
    expect((await agent.post('/api/v1/institutions/1/discover')).status).toBe(202);
    const done = await waitForDiscovery(agent);
    expect(done).toMatchObject({ status: 'completed', attempt: 2, retryAt: null });
    expect(calls).toBe(2);
  });

  it('recusa instituição inativa e crawler sem e-mail de contato', async () => {
    const { agent } = await setup();
    await agent.patch('/api/v1/institutions/1').send({ active: false });
    expect((await agent.post('/api/v1/institutions/1/discover')).body.error.code).toBe(
      'INSTITUTION_INACTIVE',
    );

    const unconfigured = createApp({ db, discover: null });
    const other = request.agent(unconfigured);
    await other
      .post('/api/v1/auth/login')
      .send({ email: 'auditora@iftm.edu.br', password: 'senha-bem-longa-123' });
    await other.patch('/api/v1/institutions/1').send({ active: true });
    const res = await other.post('/api/v1/institutions/1/discover');
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('CRAWLER_NOT_CONFIGURED');
  });

  it('responde 404 para instituição inexistente', async () => {
    const { agent } = await setup();
    expect((await agent.post('/api/v1/institutions/999/discover')).status).toBe(404);
    expect((await agent.get('/api/v1/institutions/999/routes')).status).toBe(404);
  });
});

const emptyResult = (origin: string): DiscoveryResult => ({
  origin,
  source: 'crawler',
  robotsTxtFound: false,
  sitemapFiles: [],
  routes: [],
  blockedByRobots: 0,
  failed: 0,
  stoppedEarly: null,
  offDomainHost: null,
  checks: [],
});

describe('fila da descoberta (ADR 0017)', () => {
  const addInstitution = async (
    agent: Awaited<ReturnType<typeof setup>>['agent'],
    acronym: string,
  ) =>
    (
      await agent.post('/api/v1/institutions').send({
        name: `Instituto ${acronym}`,
        acronym,
        domain: `${acronym.toLowerCase()}.edu.br`,
      })
    ).body.institution.id as number;

  it('sem vaga, a instituição espera na fila e roda quando a anterior termina', async () => {
    const releases = new Map<string, (value: DiscoveryResult) => void>();
    discover = (domain) => new Promise((resolve) => releases.set(domain, resolve));
    const { agent } = await setup({ discoveryConcurrency: 1 });
    const other = await addInstitution(agent, 'IFX');

    await agent.post('/api/v1/institutions/1/discover');
    const queued = await agent.post(`/api/v1/institutions/${other}/discover`);
    expect(queued.body.discovery).toMatchObject({ status: 'queued', startedAt: null });

    releases.get('iftm.edu.br')?.(emptyResult(ORIGIN));
    expect((await waitForStatus(agent, 'running', other)).startedAt).toEqual(expect.any(String));
    releases.get('ifx.edu.br')?.(emptyResult('https://ifx.edu.br'));
    expect((await waitForDiscovery(agent, other)).status).toBe('completed');
  });

  it('sobrevive a um reinício: a rodada interrompida volta para a fila e o resultado fica gravado', async () => {
    discover = () => new Promise<DiscoveryResult>(() => {});
    const first = await setup();
    await first.agent.post('/api/v1/institutions/1/discover');
    await waitForStatus(first.agent, 'running');
    // A API para no meio da descoberta.
    first.app.services.discovery.close();

    discover = crawl(iftmSite());
    const second = await setup();
    second.app.services.discovery.resume();
    const done = await waitForDiscovery(second.agent);
    expect(done).toMatchObject({ status: 'completed', summary: { found: 5, created: 5 } });

    // Outra instância (a API de novo reiniciada) lê o resumo do banco, não da memória.
    const third = await setup();
    const again = discoveryResponseSchema.parse(
      (await third.agent.get('/api/v1/institutions/1/discovery')).body,
    );
    expect(again.discovery).toMatchObject({ status: 'completed', summary: { found: 5 } });
  });

  it('em lote: põe na fila as que não estão em andamento e lista a situação de cada uma', async () => {
    const releases: ((value: DiscoveryResult) => void)[] = [];
    discover = () => new Promise((resolve) => releases.push(resolve));
    const { agent } = await setup({ discoveryConcurrency: 1 });
    const other = await addInstitution(agent, 'IFX');
    await agent.post('/api/v1/institutions/1/discover');

    const batch = await agent.post('/api/v1/discoveries').send({ institutionIds: [1, other] });
    expect(batch.status).toBe(202);
    expect(
      discoveryListResponseSchema
        .parse(batch.body)
        .discoveries.map((d) => [d.institutionId, d.status]),
    ).toEqual([
      [1, 'running'],
      [other, 'queued'],
    ]);
    // A que já rodava não ganhou uma segunda rodada.
    releases.shift()?.(emptyResult(ORIGIN));
    await waitForStatus(agent, 'running', other);
    releases.shift()?.(emptyResult('https://ifx.edu.br'));
    await waitForDiscovery(agent, other);
    expect(releases).toHaveLength(0);

    const list = await agent.get(`/api/v1/discoveries?institutionIds=1,${other}`);
    expect(discoveryListResponseSchema.parse(list.body).discoveries.map((d) => d.status)).toEqual([
      'completed',
      'completed',
    ]);
    expect((await agent.get('/api/v1/discoveries?institutionIds=1,999')).status).toBe(404);
    expect((await agent.post('/api/v1/discoveries').send({ institutionIds: [] })).status).toBe(400);
  });
});

describe('PATCH /api/v1/routes/:id', () => {
  async function discovered() {
    const ctx = await setup();
    await ctx.agent.post('/api/v1/institutions/1/discover');
    await waitForDiscovery(ctx.agent);
    const routes = await listRoutes(ctx.agent);
    const noticias = routes.find((r) => r.normalizedUrl === `${ORIGIN}/noticias`);
    if (!noticias) throw new Error('rota ausente');
    return { ...ctx, id: noticias.id };
  }

  it('confirma atribuindo função', async () => {
    const { agent, id } = await discovered();
    const res = await agent
      .patch(`/api/v1/routes/${id}`)
      .send({ status: 'confirmed', functionKey: 'student_support' });
    expect(res.status).toBe(200);
    expect(res.body.route).toMatchObject({ status: 'confirmed', functionKey: 'student_support' });
    expect(res.body.route.confirmedAt).not.toBeNull();
  });

  it('exclui só com motivo e limpa o motivo ao voltar para sugestão', async () => {
    const { agent, id } = await discovered();
    expect((await agent.patch(`/api/v1/routes/${id}`).send({ status: 'excluded' })).status).toBe(
      400,
    );

    const excluded = await agent
      .patch(`/api/v1/routes/${id}`)
      .send({ status: 'excluded', exclusionReason: 'Página duplicada' });
    expect(excluded.body.route).toMatchObject({
      status: 'excluded',
      exclusionReason: 'Página duplicada',
    });

    const back = await agent.patch(`/api/v1/routes/${id}`).send({ status: 'suggested' });
    expect(back.body.route).toMatchObject({
      status: 'suggested',
      exclusionReason: null,
      confirmedAt: null,
    });
  });

  it('remove a função', async () => {
    const { agent } = await discovered();
    const home = (await listRoutes(agent)).find((r) => r.functionKey === 'home');
    const res = await agent.patch(`/api/v1/routes/${home?.id}`).send({ functionKey: null });
    expect(res.body.route.functionKey).toBeNull();
    expect(res.body.route.status).toBe('suggested');
  });

  it('filtra a listagem por situação', async () => {
    const { agent, id } = await discovered();
    await agent.patch(`/api/v1/routes/${id}`).send({ status: 'confirmed' });
    const confirmed = await listRoutes(agent, '?status=confirmed');
    expect(confirmed.map((r) => r.id)).toEqual([id]);
    expect((await agent.get('/api/v1/institutions/1/routes?status=qualquer')).status).toBe(400);
  });

  it('responde 404 para rota inexistente', async () => {
    const { agent } = await setup();
    expect((await agent.patch('/api/v1/routes/999').send({ status: 'confirmed' })).status).toBe(
      404,
    );
  });
});

describe('uma rota confirmada por função', () => {
  async function discovered() {
    const ctx = await setup();
    await ctx.agent.post('/api/v1/institutions/1/discover');
    await waitForDiscovery(ctx.agent);
    const byUrl = Object.fromEntries(
      (await listRoutes(ctx.agent)).map((r) => [r.normalizedUrl, r]),
    );
    return { ...ctx, byUrl };
  }

  it('recusa uma segunda rota confirmada para a mesma função, a menos que seja troca', async () => {
    const { agent, byUrl } = await discovered();
    const ingresso = byUrl[`${ORIGIN}/ingresso`]!;
    const noticias = byUrl[`${ORIGIN}/noticias`]!;
    await agent
      .patch(`/api/v1/routes/${ingresso.id}`)
      .send({ status: 'confirmed', functionKey: 'admission' });

    const conflict = await agent
      .patch(`/api/v1/routes/${noticias.id}`)
      .send({ status: 'confirmed', functionKey: 'admission' });
    expect(conflict.status).toBe(409);
    expect(conflict.body.error).toMatchObject({
      code: 'FUNCTION_ALREADY_CONFIRMED',
      details: { routeId: ingresso.id },
    });

    const swap = await agent
      .patch(`/api/v1/routes/${noticias.id}`)
      .send({ status: 'confirmed', functionKey: 'admission', replaceConfirmed: true });
    expect(swap.status).toBe(200);
    const after = Object.fromEntries((await listRoutes(agent)).map((r) => [r.normalizedUrl, r]));
    expect(after[`${ORIGIN}/ingresso`]).toMatchObject({ status: 'suggested', confirmedAt: null });
    expect(after[`${ORIGIN}/noticias`]).toMatchObject({
      status: 'confirmed',
      functionKey: 'admission',
    });
  });

  it('aceita URL manual do domínio, já confirmada, e recusa outro domínio', async () => {
    const { agent } = await discovered();
    const created = await agent
      .post('/api/v1/institutions/1/routes')
      .send({ url: 'https://www.iftm.edu.br/biblioteca-central/#topo', functionKey: 'library' });
    expect(created.status).toBe(201);
    expect(created.body.route).toMatchObject({
      normalizedUrl: 'https://www.iftm.edu.br/biblioteca-central',
      source: 'manual',
      status: 'confirmed',
      functionKey: 'library',
    });

    const outside = await agent
      .post('/api/v1/institutions/1/routes')
      .send({ url: 'https://gov.br/biblioteca', functionKey: 'library', replaceConfirmed: true });
    expect(outside.status).toBe(422);
    expect(outside.body.error.code).toBe('OUTSIDE_DOMAIN');

    // Homologação fica fora como na descoberta (3.1.6).
    const staging = await agent.post('/api/v1/institutions/1/routes').send({
      url: 'https://hml.iftm.edu.br/biblioteca',
      functionKey: 'library',
      replaceConfirmed: true,
    });
    expect(staging.status).toBe(422);
    expect(staging.body.error.code).toBe('DEV_HOST');
  });
});

describe('substituição de rota (3.1.7)', () => {
  it('detecta rota confirmada removida, sugere outra da mesma função e só troca com confirmação', async () => {
    const { agent } = await setup();
    await agent.post('/api/v1/institutions/1/discover');
    await waitForDiscovery(agent);
    const ingresso = (await listRoutes(agent)).find(
      (r) => r.normalizedUrl === `${ORIGIN}/ingresso`,
    )!;
    await agent
      .patch(`/api/v1/routes/${ingresso.id}`)
      .send({ status: 'confirmed', functionKey: 'admission' });

    // O portal mudou: /ingresso some (404) e surge /processo-seletivo.
    discover = crawl(
      fakeSite({
        'https://iftm.edu.br/robots.txt': { redirect: `${ORIGIN}/robots.txt` },
        [`${ORIGIN}/robots.txt`]: { status: 404, body: '' },
        [`${ORIGIN}/`]: { body: html('IFTM', links(['/processo-seletivo', 'Processo seletivo'])) },
        [`${ORIGIN}/processo-seletivo`]: { body: html('Processo seletivo 2027') },
        [`${ORIGIN}/ingresso`]: { status: 404, body: 'não encontrada' },
      }),
    );
    await agent.post('/api/v1/institutions/1/discover');
    const discovery = await waitForDiscovery(agent);
    expect(discovery.replacements).toHaveLength(1);
    const [replacement] = discovery.replacements;
    expect(replacement).toMatchObject({
      routeId: ingresso.id,
      functionKey: 'admission',
      reason: 'not_found',
      httpStatus: 404,
      candidateUrl: `${ORIGIN}/processo-seletivo`,
    });

    // Nada foi aplicado sozinho.
    const before = await listRoutes(agent);
    expect(before.find((r) => r.id === ingresso.id)?.status).toBe('confirmed');

    const res = await agent
      .post(`/api/v1/routes/${ingresso.id}/replace`)
      .send({ newRouteId: replacement!.candidateRouteId });
    expect(res.status).toBe(200);
    expect(res.body.replaced).toMatchObject({
      status: 'excluded',
      replacedByRouteId: replacement!.candidateRouteId,
      exclusionReason: `Substituída por ${ORIGIN}/processo-seletivo`,
    });
    expect(res.body.route).toMatchObject({ status: 'confirmed', functionKey: 'admission' });

    const after = await agent.get('/api/v1/institutions/1/discovery');
    expect(after.body.discovery.replacements).toEqual([]);
  });

  it('redirecionamento permanente sugere o destino', async () => {
    const { agent } = await setup();
    await agent.post('/api/v1/institutions/1/discover');
    await waitForDiscovery(agent);
    const biblioteca = (await listRoutes(agent)).find(
      (r) => r.normalizedUrl === `${ORIGIN}/biblioteca`,
    )!;
    await agent
      .patch(`/api/v1/routes/${biblioteca.id}`)
      .send({ status: 'confirmed', functionKey: 'library' });

    discover = crawl(
      fakeSite({
        'https://iftm.edu.br/robots.txt': { redirect: `${ORIGIN}/robots.txt` },
        [`${ORIGIN}/robots.txt`]: { status: 404, body: '' },
        [`${ORIGIN}/`]: { body: html('IFTM') },
        [`${ORIGIN}/biblioteca`]: { redirect: '/bibliotecas/', status: 308 },
        [`${ORIGIN}/bibliotecas/`]: { body: html('Bibliotecas') },
      }),
    );
    await agent.post('/api/v1/institutions/1/discover');
    const discovery = await waitForDiscovery(agent);
    expect(discovery.replacements[0]).toMatchObject({
      reason: 'moved',
      httpStatus: 308,
      candidateUrl: `${ORIGIN}/bibliotecas`,
    });
  });

  it('redirecionamento permanente para fora do domínio não vira candidata', async () => {
    const { agent } = await setup();
    await agent.post('/api/v1/institutions/1/discover');
    await waitForDiscovery(agent);
    const biblioteca = (await listRoutes(agent)).find(
      (r) => r.normalizedUrl === `${ORIGIN}/biblioteca`,
    )!;
    await agent
      .patch(`/api/v1/routes/${biblioteca.id}`)
      .send({ status: 'confirmed', functionKey: 'library' });

    discover = crawl(
      fakeSite({
        'https://iftm.edu.br/robots.txt': { redirect: `${ORIGIN}/robots.txt` },
        [`${ORIGIN}/robots.txt`]: { status: 404, body: '' },
        [`${ORIGIN}/`]: { body: html('IFTM') },
        [`${ORIGIN}/biblioteca`]: { redirect: 'https://www.gov.br/biblioteca', status: 301 },
        'https://www.gov.br/biblioteca': { body: html('Biblioteca') },
      }),
    );
    await agent.post('/api/v1/institutions/1/discover');
    const discovery = await waitForDiscovery(agent);
    expect(discovery.replacements[0]).toMatchObject({
      reason: 'moved',
      httpStatus: 301,
      candidateUrl: null,
    });
    expect((await listRoutes(agent)).map((r) => r.normalizedUrl)).not.toContain(
      'https://www.gov.br/biblioteca',
    );
  });

  it('não substitui por rota confirmada de outra função', async () => {
    const { agent } = await setup();
    await agent.post('/api/v1/institutions/1/discover');
    await waitForDiscovery(agent);
    const routes = await listRoutes(agent);
    const ingresso = routes.find((r) => r.normalizedUrl === `${ORIGIN}/ingresso`)!;
    const biblioteca = routes.find((r) => r.normalizedUrl === `${ORIGIN}/biblioteca`)!;
    await agent
      .patch(`/api/v1/routes/${ingresso.id}`)
      .send({ status: 'confirmed', functionKey: 'admission' });
    await agent
      .patch(`/api/v1/routes/${biblioteca.id}`)
      .send({ status: 'confirmed', functionKey: 'library' });

    const res = await agent
      .post(`/api/v1/routes/${ingresso.id}/replace`)
      .send({ newRouteId: biblioteca.id });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('FUNCTION_ALREADY_CONFIRMED');
    const after = await listRoutes(agent);
    expect(after.find((r) => r.id === biblioteca.id)).toMatchObject({
      status: 'confirmed',
      functionKey: 'library',
    });
  });

  it('só substitui rota confirmada, por outra da mesma instituição', async () => {
    const { agent } = await setup();
    await agent.post('/api/v1/institutions/1/discover');
    await waitForDiscovery(agent);
    const [a, b] = await listRoutes(agent);
    const res = await agent.post(`/api/v1/routes/${a!.id}/replace`).send({ newRouteId: b!.id });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('ROUTE_NOT_CONFIRMED');
  });
});

describe('função não encontrada (ADR 0013)', () => {
  const absence = (key: string) => `/api/v1/institutions/1/functions/${key}/absence`;

  it('marca com motivo, lista junto das rotas e desfaz', async () => {
    const { agent } = await setup();
    expect((await agent.put(absence('class_schedule')).send({ reason: 'curto' })).status).toBe(400);
    expect(
      (await agent.put(absence('inexistente')).send({ reason: 'Procurei em tudo.' })).status,
    ).toBe(400);

    const marked = await agent
      .put(absence('class_schedule'))
      .send({ reason: 'Procurei no menu, no mapa do site e na busca.' });
    expect(marked.status).toBe(200);
    expect(marked.body.absence).toMatchObject({
      institutionId: 1,
      functionKey: 'class_schedule',
      reason: 'Procurei no menu, no mapa do site e na busca.',
    });
    const listed = routeListResponseSchema.parse(
      (await agent.get('/api/v1/institutions/1/routes')).body,
    );
    expect(listed.absences.map((a) => a.functionKey)).toEqual(['class_schedule']);

    expect((await agent.delete(absence('class_schedule'))).status).toBe(204);
    const after = routeListResponseSchema.parse(
      (await agent.get('/api/v1/institutions/1/routes')).body,
    );
    expect(after.absences).toEqual([]);
  });

  it('não marca função com rota confirmada; confirmar uma rota desfaz a marcação', async () => {
    const { agent } = await setup();
    await agent.put(absence('library')).send({ reason: 'Não achei no menu principal do portal.' });
    const created = await agent
      .post('/api/v1/institutions/1/routes')
      .send({ url: 'https://iftm.edu.br/biblioteca', functionKey: 'library' });
    expect(created.status).toBe(201);
    const listed = routeListResponseSchema.parse(
      (await agent.get('/api/v1/institutions/1/routes')).body,
    );
    expect(listed.absences).toEqual([]);

    const refused = await agent
      .put(absence('library'))
      .send({ reason: 'Tentando marcar mesmo assim.' });
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('FUNCTION_ALREADY_CONFIRMED');
  });
});

describe('o que volta sozinho para a fila (ADR 0020)', () => {
  it.each([
    ['Falha ao acessar https://a.edu.br/: o portal não respondeu em 40 s [timeout]', true],
    [
      'Falha ao acessar https://a.edu.br/robots.txt: o servidor não aceitou a conexão a tempo [UND_ERR_CONNECT_TIMEOUT]',
      true,
    ],
    ['A página inicial respondeu HTTP 503.', true],
    ['O robots.txt respondeu HTTP 429: pelo protocolo (RFC 9309)...', true],
    ['A página inicial respondeu HTTP 404.', false],
    ['O robots.txt do portal proíbe o acesso da ferramenta à página inicial.', false],
    ['O portal manda a ferramenta para fora do domínio da instituição (x.com).', false],
  ])('%s → %s', (message, expected) => {
    expect(isTransientDiscoveryFailure(message)).toBe(expected);
  });
});

describe('uma página por função', () => {
  it('não tira em silêncio a página de outra função; explica e mantém a primeira', async () => {
    const db = createTestDatabase();
    seed(db);
    const app = createApp({ db, auditor: null, discover: null });
    const agent = await loggedInAgent(app, db);
    const { institution, routes } = seedInstitutionWithRoutes(db, {
      domain: 'if-x.edu.br',
      acronym: 'IFX',
      urls: [{ url: 'https://if-x.edu.br/estudante', functionKey: 'student_support' }],
    });
    const chosen = await agent
      .patch(`/api/v1/routes/${routes[0]!.id}`)
      .send({ status: 'confirmed', functionKey: 'accessibility_support', replaceConfirmed: true });
    expect(chosen.status).toBe(409);
    expect(chosen.body.error.code).toBe('ROUTE_IN_USE');
    expect(chosen.body.error.message).toContain('Assistência estudantil');
    const typed = await agent.post(`/api/v1/institutions/${institution.id}/routes`).send({
      url: 'https://if-x.edu.br/estudante',
      functionKey: 'accessibility_support',
      replaceConfirmed: true,
    });
    expect(typed.body.error.code).toBe('ROUTE_IN_USE');
    const list = await agent.get(`/api/v1/institutions/${institution.id}/routes`);
    expect(list.body.routes[0]).toMatchObject({
      functionKey: 'student_support',
      status: 'confirmed',
    });
  });
});
