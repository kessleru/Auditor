import { type Browser, chromium } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startLocalSite } from '../auditor/__fixtures__/local-server.js';
import { startTaskRecording } from './task-recorder.js';

const page = (title: string, body: string) =>
  `<!doctype html><html lang="pt-BR"><head><title>${title}</title></head><body>${body}</body></html>`;

let site: Awaited<ReturnType<typeof startLocalSite>>;
beforeAll(async () => {
  site = await startLocalSite({
    '/': page(
      'Início',
      '<a href="/institucional">Institucional</a><p id="texto">Texto solto</p><button id="menu" type="button">Menu</button>',
    ),
    '/institucional': page(
      'Institucional',
      '<a href="/">Início</a><a href="/contato">Contato</a><form action="/busca"><input name="q" aria-label="Buscar"></form><select aria-label="Campus"><option>A</option><option>B</option></select>',
    ),
    '/contato': page('Contato', '<p>Telefone</p>'),
    '/busca': page('Busca', '<p>Resultados</p>'),
  });
});
afterAll(() => site.close());

describe('gravador da tarefa-alvo', () => {
  it('conta cliques, escolhas e buscas; ignora área vazia; profundidade sem idas e voltas', async () => {
    let browser!: Browser;
    const session = await startTaskRecording(
      async () => (browser = await chromium.launch()),
      `${site.origin}/`,
      { maxSeconds: 300, maxInteractions: 15 },
    );
    const tab = browser.contexts()[0]!.pages()[0]!;
    const settle = () => tab.waitForTimeout(700); // passa a janela de um gesto só

    await tab.click('#texto'); // área sem nada clicável: não conta
    await tab.click('#menu');
    await settle();
    await Promise.all([tab.waitForURL('**/institucional'), tab.click('text=Institucional')]);
    await settle();
    await tab.focus('select'); // escolha pelo teclado: evento confiável, como o de uma pessoa
    await tab.keyboard.press('ArrowDown');
    await settle();
    await Promise.all([tab.waitForURL('**/'), tab.click('text=Início')]); // volta ao início
    await settle();
    await Promise.all([tab.waitForURL('**/institucional'), tab.click('text=Institucional')]);
    await settle();
    await tab.fill('input[name=q]', 'contato');
    await Promise.all([tab.waitForURL('**/busca**'), tab.press('input[name=q]', 'Enter')]);
    await tab.waitForLoadState('load');

    const state = session.state();
    expect(state.interactions).toBe(6); // menu, link, lista, link, link, busca
    expect(state.depth).toBe(2); // início → institucional → busca
    expect(state.path.map((p) => new URL(p.url).pathname)).toEqual([
      '/',
      '/institucional',
      '/',
      '/institucional',
      '/busca',
    ]);
    expect(state.path[1]!.title).toBe('Institucional');

    const final = await session.stop();
    expect(final).toMatchObject({ running: false, endedReason: 'stopped', interactions: 6 });
    expect(browser.isConnected()).toBe(false);
  });

  it('para sozinho ao bater o limite de interações', async () => {
    let browser!: Browser;
    const session = await startTaskRecording(
      async () => (browser = await chromium.launch()),
      `${site.origin}/`,
      { maxSeconds: 300, maxInteractions: 2 },
    );
    const tab = browser.contexts()[0]!.pages()[0]!;
    await tab.click('#menu');
    await tab.waitForTimeout(700);
    await tab.click('#menu').catch(() => {});
    await expect.poll(() => session.state().endedReason).toBe('limit');
    expect(session.state()).toMatchObject({ running: false, interactions: 2 });
  });

  it('fechar a janela encerra a gravação', async () => {
    let browser!: Browser;
    const session = await startTaskRecording(
      async () => (browser = await chromium.launch()),
      `${site.origin}/`,
      { maxSeconds: 300, maxInteractions: 15 },
    );
    await browser.contexts()[0]!.pages()[0]!.close();
    await expect.poll(() => session.state().endedReason).toBe('closed');
  });
});
