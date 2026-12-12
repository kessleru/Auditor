import {
  pagePassesSchema,
  pageViewerSchema,
  screenReaderReadingSchema,
} from '@auditoria-rf/contracts';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import type { DB } from '../../db/client.js';
import { findings } from '../../db/schema.js';
import { seed } from '../../db/seeds/seed.js';
import { loggedInAgent } from '../../test/auth.js';
import {
  fakeAuditor,
  okOutcome,
  seedInstitutionWithRoutes,
  tempDir,
} from '../../test/collections.js';
import { createTestDatabase } from '../../test/db.js';

let db: DB;
let snapshots: ReturnType<typeof tempDir>;

beforeEach(() => {
  db = createTestDatabase();
  seed(db);
  snapshots = tempDir();
});

afterEach(() => snapshots.cleanup());

/**
 * Duas páginas avaliadas do mesmo portal: a inicial (logo e banner sem alt) e a de ingresso (logo
 * sem alt). O logo repete nas duas: problema de template.
 */
async function collected() {
  const { institution } = seedInstitutionWithRoutes(db, {
    domain: 'if-a.edu.br',
    acronym: 'IFA',
    urls: [
      { url: 'https://www.if-a.edu.br', functionKey: 'home' },
      { url: 'https://www.if-a.edu.br/ingresso', functionKey: 'admission' },
    ],
  });
  const app = createApp({
    db,
    discover: null,
    snapshotsDir: snapshots.dir,
    auditor: fakeAuditor(async (url) => {
      const outcome = okOutcome(
        url.endsWith('ingresso')
          ? [{ rule: 'image-alt', targets: ['img.logo'] }]
          : [{ rule: 'image-alt', targets: ['img.logo', 'img.banner'] }],
      );
      if (!outcome.ok) throw new Error('inesperado');
      // O navegador terminou num endereço com barra (redirecionamento): é a base dos recursos.
      return {
        ...outcome,
        html: `<html><head><title>${url}</title></head><body><img class="logo" src="logo.png"></body></html>`,
        results: { ...outcome.results, url: `${url}/` },
        highContrast: {
          found: true,
          control: 'Alto contraste',
          controlFailsContrast: false,
          changed: true,
          before: 3,
          violations: 1,
          passes: 40,
          incomplete: 0,
          failing: [{ selector: 'a.rodape', html: '<a class="rodape">' }],
          error: null,
          html: '<html><body class="contraste"><a class="rodape">Contato</a></body></html>',
        },
        screenReader: {
          items: [
            { kind: 'heading', role: 'heading', name: 'Portal', level: 1, selector: 'h1' },
            { kind: 'image', role: 'img', name: '', selector: 'img.logo' },
          ],
          bySelector: {
            'img.logo': { kind: 'image', role: 'img', name: '', selector: 'img.logo' },
          },
          truncated: false,
        },
      };
    }),
  });
  const agent = await loggedInAgent(app, db);
  const { body } = await agent
    .post('/api/v1/collections')
    .send({ institutionIds: [institution.id], functions: ['home', 'admission'] });
  const collectionId = body.collection.id as number;
  await app.services.collections.waitForFinish(collectionId);
  return { app, agent, institution, collectionId };
}

describe('GET /api/v1/collections/:id/institutions/:institutionId/pages', () => {
  it('o auditor vê todas as páginas, com cada achado numerado e o que é', async () => {
    const { agent, institution, collectionId } = await collected();
    const res = await agent.get(
      `/api/v1/collections/${collectionId}/institutions/${institution.id}/pages`,
    );
    expect(res.status).toBe(200);
    const viewer = pageViewerSchema.parse(res.body);
    expect(viewer.scope).toBe('all');
    expect(viewer.viewport).toEqual({ width: 1280, height: 800 });
    expect(viewer.pages.map((p) => p.functionKey)).toEqual(['home', 'admission']);
    const [home, admission] = viewer.pages;
    expect(home!.previewUrl).toBe(`/api/v1/pages/${home!.pageId}/preview`);
    expect(home!.markers.map((m) => [m.number, m.selector, m.validation])).toEqual([
      // Regra objetiva: confirmada pelo sistema na coleta (ADR 0026).
      [1, 'img.logo', 'confirmed'],
      [2, 'img.banner', 'confirmed'],
    ]);
    const logo = home!.markers[0]!;
    // Título e descrição em português (locale do axe), não o `help` em inglês gravado.
    expect(logo.title).toMatch(/imagens/i);
    expect(logo.severity).toBe('critical');
    // O logo está nas duas páginas avaliadas: problema de template.
    expect(logo).toMatchObject({ problemPages: 2, template: true });
    expect(home!.markers[1]).toMatchObject({ problemPages: 1, template: false });
    expect(admission!.markers).toHaveLength(1);
  });

  it('sem sessão: 401; coleta ou portal inexistente: 404', async () => {
    const { app, agent, institution, collectionId } = await collected();
    const path = `/api/v1/collections/${collectionId}/institutions/${institution.id}/pages`;
    expect((await request(app).get(path)).status).toBe(401);
    expect(
      (await agent.get(`/api/v1/collections/999/institutions/${institution.id}/pages`)).status,
    ).toBe(404);
    expect(
      (await agent.get(`/api/v1/collections/${collectionId}/institutions/999/pages`)).status,
    ).toBe(404);
  });
});

describe('GET /api/v1/public/institutions/:id/pages', () => {
  it('só achados confirmados, sem a justificativa interna', async () => {
    const { app, institution } = await collected();
    const path = `/api/v1/public/institutions/${institution.id}/pages`;
    // Como numa regra que depende de interpretação: tudo pendente até a validação.
    db.update(findings).set({ validation: 'pending', validatedAutomatically: false }).run();
    let viewer = pageViewerSchema.parse((await request(app).get(path)).body);
    expect(viewer.scope).toBe('confirmed');
    expect(viewer.pages.flatMap((p) => p.markers)).toEqual([]);

    const banner = db.select().from(findings).where(eq(findings.selector, 'img.banner')).get()!;
    db.update(findings)
      .set({ validation: 'confirmed', validationNote: 'nota interna' })
      .where(eq(findings.id, banner.id))
      .run();
    viewer = pageViewerSchema.parse((await request(app).get(path)).body);
    const markers = viewer.pages.flatMap((p) => p.markers);
    expect(markers.map((m) => [m.number, m.selector])).toEqual([[1, 'img.banner']]);
    expect(markers[0]!.validationNote).toBeNull();
  });

  it('instituição sem coleta publicada: 404', async () => {
    const { app } = await collected();
    expect((await request(app).get('/api/v1/public/institutions/2/pages')).status).toBe(404);
  });
});

describe('GET /api/v1/pages/:id/preview', () => {
  it('devolve a página salva com <base> no endereço final e a CSP do sandbox', async () => {
    const { app, agent, institution, collectionId } = await collected();
    const { body } = await agent.get(
      `/api/v1/collections/${collectionId}/institutions/${institution.id}/pages`,
    );
    const home = pageViewerSchema.parse(body).pages[0]!;
    const res = await request(app).get(home.previewUrl!);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/^text\/html/);
    expect(res.headers['content-security-policy']).toContain('sandbox allow-scripts');
    expect(res.text).toContain('<base href="https://www.if-a.edu.br/">');
    expect(res.text).toContain('<img class="logo" src="logo.png">');
  });

  it('sem sessão, só páginas da coleta pública; o auditor vê qualquer uma', async () => {
    const { app, agent, institution, collectionId } = await collected();
    // Uma coleta nova, ainda na fila, não é a pública: a página dela só o auditor abre.
    const { body } = await agent
      .post('/api/v1/collections')
      .send({ institutionIds: [institution.id], functions: ['home', 'admission'] });
    await app.services.collections.waitForFinish(body.collection.id);
    const newer = pageViewerSchema.parse(
      (
        await agent.get(
          `/api/v1/collections/${body.collection.id}/institutions/${institution.id}/pages`,
        )
      ).body,
    ).pages[0]!;
    const older = pageViewerSchema.parse(
      (await agent.get(`/api/v1/collections/${collectionId}/institutions/${institution.id}/pages`))
        .body,
    ).pages[0]!;
    expect((await request(app).get(newer.previewUrl!)).status).toBe(200);
    expect((await request(app).get(older.previewUrl!)).status).toBe(404);
    expect((await agent.get(older.previewUrl!)).status).toBe(200);
    expect((await request(app).get('/api/v1/pages/9999/preview')).status).toBe(404);
  });
});

describe('alto contraste e o que passou', () => {
  it('o auditor vê o teste de alto contraste; a visão pública não', async () => {
    const { app, agent, institution, collectionId } = await collected();
    const own = pageViewerSchema.parse(
      (await agent.get(`/api/v1/collections/${collectionId}/institutions/${institution.id}/pages`))
        .body,
    );
    expect(own.pages[0]!.highContrast).toMatchObject({ found: true, before: 3, violations: 1 });
    // A página no modo alto contraste fica salva à parte, só para o auditor.
    const hcUrl = own.pages[0]!.highContrast!.previewUrl!;
    expect(hcUrl).toMatch(/modo=alto-contraste$/);
    const hc = await agent.get(hcUrl);
    expect(hc.status).toBe(200);
    expect(hc.text).toContain('<body class="contraste">');
    expect((await request(app).get(hcUrl)).status).toBe(404);
    // O HTML não vai para o JSON gravado no banco.
    expect(JSON.stringify(own.pages[0]!.highContrast)).not.toContain('<body');
    const pub = pageViewerSchema.parse(
      (await request(app).get(`/api/v1/public/institutions/${institution.id}/pages`)).body,
    );
    expect(pub.pages.every((p) => p.highContrast === null)).toBe(true);
  });

  it('lista as regras em que a página passou, com o mesmo acesso da página salva', async () => {
    const { app, agent, institution, collectionId } = await collected();
    const home = pageViewerSchema.parse(
      (await agent.get(`/api/v1/collections/${collectionId}/institutions/${institution.id}/pages`))
        .body,
    ).pages[0]!;
    const res = await request(app).get(home.passesUrl!);
    expect(res.status).toBe(200);
    const passes = pagePassesSchema.parse(res.body);
    expect(passes.rules.map((r) => r.ruleId).sort()).toEqual(['document-title', 'html-has-lang']);
    expect(passes.rules.find((r) => r.ruleId === 'html-has-lang')?.wcagCriteria).toBe('3.1.1');
    expect((await request(app).get('/api/v1/pages/9999/passes')).status).toBe(404);
  });

  it('serve a leitura simulada de leitor de tela da página', async () => {
    const { app, agent, institution, collectionId } = await collected();
    const home = pageViewerSchema.parse(
      (await agent.get(`/api/v1/collections/${collectionId}/institutions/${institution.id}/pages`))
        .body,
    ).pages[0]!;
    const res = await request(app).get(home.screenReaderUrl!);
    expect(res.status).toBe(200);
    const reading = screenReaderReadingSchema.parse(res.body);
    expect(reading.items[0]).toMatchObject({ kind: 'heading', name: 'Portal', level: 1 });
    expect(reading.bySelector['img.logo']).toMatchObject({ role: 'img', name: '' });
    expect((await request(app).get('/api/v1/pages/9999/screen-reader')).status).toBe(404);
  });
});
