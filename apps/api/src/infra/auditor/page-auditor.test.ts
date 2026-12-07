import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HostThrottle } from '../crawler/throttle.js';
import { closedPortUrl, htmlFixture, startLocalSite } from './__fixtures__/local-server.js';
import { countRules, findingsFromViolations } from './axe-mapping.js';
import { type Browser, chromium } from 'playwright';
import {
  AXE_VERSION,
  createPlaywrightAuditor,
  describeFailure,
  isTransientFailure,
} from './page-auditor.js';

// Navegador real contra HTML servido localmente (critério de aceite da Fase 4).

const auditor = createPlaywrightAuditor({
  userAgent: 'AuditoriaRF/1.0 (+teste)',
  throttle: new HostThrottle(),
  minIntervalMs: 0,
  navigationTimeoutMs: 10_000,
});
let site: Awaited<ReturnType<typeof startLocalSite>>;

beforeAll(async () => {
  site = await startLocalSite({
    '/violacoes': htmlFixture('violacoes.html'),
    '/conforme': htmlFixture('conforme.html'),
    '/erro': { status: 500, body: 'erro' },
    '/edital.pdf': { status: 200, body: '%PDF-1.4', contentType: 'application/pdf' },
    // Proteção contra robôs: o portal manda para um desafio noutro domínio.
    '/bloqueado': { status: 302, body: '', location: 'http://localhost:{port}/desafio' },
    '/desafio': '<!doctype html><html lang="en"><title>Challenge</title><h1>Are you human?</h1>',
    // Barra de acessibilidade: o botão liga uma classe que corrige o contraste do texto cinza.
    '/alto-contraste': `<!doctype html><html lang="pt-BR"><title>Portal</title>
      <style>p{color:#aaa;background:#fff} .contraste p{color:#fff;background:#000}</style>
      <body><main><h1>Portal</h1><button type="button" onclick="document.body.classList.toggle('contraste')">Alto contraste</button>
      <p>Texto claro demais</p><p>Outro texto claro</p></main></body></html>`,
    // Páginas que não são o conteúdo do portal (ADR 0023).
    '/desafio-local':
      '<!doctype html><html lang="en"><title>Just a moment...</title><h1>Checking your browser</h1>',
    '/sumiu':
      '<!doctype html><html lang="pt-BR"><title>Página não encontrada</title><main><h1>Página não encontrada</h1><p>Use a busca.</p></main>',
    '/restrito': { status: 302, body: '', location: '/accounts/login/?next=/restrito' },
    '/accounts/login/?next=/restrito':
      '<!doctype html><html lang="pt-BR"><title>Entrar</title><form><label>Senha <input type="password"></label></form>',
    '/redireciona-por-script': `<!doctype html><html lang="pt-BR"><title>Aguarde</title><p>Aguarde…</p><script>setTimeout(() => location.href = '/conforme', 300)</script>`,
    '/conteudo-tardio': `<!doctype html><html lang="pt-BR"><title>App</title><main><h1 id="t"></h1></main><script>setTimeout(() => document.getElementById('t').textContent = 'Conteúdo que chegou depois', 2500)</script>`,
    '/trava': `<!doctype html><html lang="pt-BR"><title>Trava</title><main><h1>Trava</h1><p>texto</p></main><script>addEventListener('load', () => setTimeout(() => { while (true) {} }, 50))</script>`,
    // Widget que nunca deixa a rede ociosa (VLibras, chat): recua para o evento load.
    '/widget-sem-fim': `<!doctype html><html lang="pt-BR"><title>Portal</title><main><h1>Portal</h1><p>Notícias</p></main><script>setInterval(() => fetch('/conforme?' + Math.random()), 200)</script>`,
    // Banner que aparece com fade infinito: sem congelar, o texto preto sai com contraste baixo.
    '/fade': `<!doctype html><html lang="pt-BR"><title>Portal</title><style>@keyframes f{from{opacity:0}to{opacity:1}} .s{animation:f 4s infinite}</style><main><h1>Portal</h1><p class="s" style="color:#000">Slide do banner</p></main>`,
    // Leitor de tela simulado (ADR 0024): ordem do documento, papel, nome e estado.
    '/leitor': `<!doctype html><html lang="pt-BR"><title>Portal</title><body>
      <nav aria-label="Menu"><a href="/a">Início</a></nav>
      <main><h1>Notícias</h1><p>Leia o <a href="/edital">edital</a> até sexta.</p>
      <a href="/mais" class="vazio"><i class="icone"></i></a>
      <label><input type="checkbox" checked> Aceito</label>
      <img src="x.png" class="semalt"><ul><li>um</li><li>dois</li></ul></main></body></html>`,
    // Variações do controle de alto contraste.
    '/contraste-so': `<!doctype html><html lang="pt-BR"><title>Portal</title><style>p{color:#aaa} .c p{color:#fff;background:#000}</style><body><main><h1>Portal</h1><a href="#" onclick="document.body.classList.toggle('c');return false">Contraste</a><p>Texto claro</p></main></body></html>`,
    '/contraste-menu': `<!doctype html><html lang="pt-BR"><title>Portal</title><style>p{color:#aaa} .c p{color:#fff;background:#000} .m{display:none}</style><body><main><h1>Portal</h1><div class="m"><button onclick="document.body.classList.toggle('c')">Alto contraste</button></div><p>Texto claro</p></main></body></html>`,
    '/contraste-filtro': `<!doctype html><html lang="pt-BR"><title>Portal</title><style>p{color:#aaa}</style><body><main><h1>Portal</h1><button onclick="document.documentElement.style.filter='invert(1)'">Alto contraste</button><p>Texto claro</p></main></body></html>`,
    // Aviso de cookies fixo no rodapé, por cima de um link sem nome que já está na janela.
    '/aviso-cookies': `<!doctype html><html lang="pt-BR"><title>Aviso</title><body style="height:3000px;margin:0">
      <main><h1>Portal</h1><a id="alvo" href="/x" style="position:absolute;top:640px;left:20px;width:200px;height:40px;background:#00ff00"></a></main>
      <div role="dialog" aria-label="Cookies" style="position:fixed;bottom:0;left:0;right:0;height:250px;background:#0000ff;color:#fff">Aceite os cookies</div>
    </body></html>`,
  });
});

afterAll(async () => {
  await auditor.close();
  await site.close();
});

describe('createPlaywrightAuditor', { timeout: 60_000 }, () => {
  it('encontra as violações conhecidas da página de teste', async () => {
    const outcome = await auditor.audit(`${site.origin}/violacoes`);
    if (!outcome.ok) throw new Error(outcome.error);

    const violated = outcome.results.violations.map((r) => r.id).sort();
    expect(violated).toEqual([
      'color-contrast',
      'html-has-lang',
      'image-alt',
      'label',
      'link-name',
    ]);

    const findings = findingsFromViolations(outcome.results.violations, 1);
    const byRule = Object.fromEntries(findings.map((f) => [f.ruleId, f]));
    expect(byRule['image-alt']).toMatchObject({
      wcagCriteria: '1.1.1',
      principle: 'perceivable',
      severity: 'critical',
    });
    expect(byRule['color-contrast']).toMatchObject({ wcagCriteria: '1.4.3', selector: 'p' });
    expect(byRule['html-has-lang']).toMatchObject({
      wcagCriteria: '3.1.1',
      principle: 'understandable',
    });
    expect(byRule['link-name']).toMatchObject({
      wcagCriteria: '2.4.4, 4.1.2',
      principle: 'operable',
      selector: '#logo',
    });
    expect(byRule['label']?.selector).toBe('#busca');
    expect(byRule['color-contrast']?.evidenceJson).toMatchObject({
      kind: 'contrast',
      fgColor: '#bbbbbb',
      bgColor: '#ffffff',
      expectedContrastRatio: 4.5,
    });

    // Com o que o navegador leu dos elementos: fonte, imagem, destino do link e tipo do campo.
    const withFacts = Object.fromEntries(
      findingsFromViolations(outcome.results.violations, 1, outcome.elementFacts).map((f) => [
        f.ruleId,
        f.evidenceJson,
      ]),
    );
    expect(withFacts['color-contrast']).toMatchObject({
      kind: 'contrast',
      fontFamily: expect.stringMatching(/\S/),
    });
    expect(withFacts['image-alt']).toEqual({
      kind: 'image',
      src: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=',
    });
    expect(withFacts['link-name']).toEqual({ kind: 'link', href: `${site.origin}/` });
    expect(withFacts['label']).toEqual({ kind: 'field', fieldType: 'text' });
    expect(withFacts['html-has-lang']).toBeNull();

    // Foto de cada elemento reprovado visível (JPEG), nunca da página inteira.
    const shot = (ruleId: string, selector: string) =>
      outcome.screenshots.find((s) => s.ruleId === ruleId && s.selector === selector);
    for (const [ruleId, selector] of [
      ['color-contrast', 'p'],
      ['label', '#busca'],
      ['link-name', '#logo'],
    ]) {
      expect([...(shot(ruleId!, selector!)?.image.subarray(0, 2) ?? [])]).toEqual([0xff, 0xd8]);
    }
    expect(shot('html-has-lang', 'html')).toBeUndefined();
    // A foto sai depois do snapshot: o destaque não aparece no HTML salvo.
    expect(outcome.html).not.toContain('data-auditoria-rf-alvo');

    // A imagem com alt passa em image-alt, mas a regra continua violada: conta como violação.
    const counts = countRules(outcome.results);
    expect(counts.violations).toBe(5);
    expect(outcome.results.passes.map((r) => r.id)).toContain('image-alt');
    expect(outcome.results.testEngine.version).toBe('4.13.0');
    expect(outcome.html).toContain('Portal de teste');
    expect(outcome.httpStatus).toBe(200);
    // Tempo de carregamento medido pelo navegador (Navigation Timing).
    expect(outcome.loadTimeMs).toEqual(expect.any(Number));
    expect(outcome.loadTimeMs).toBeGreaterThan(0);
    expect(outcome.loadTimeMs).toBeLessThan(10_000);
  });

  it('centraliza o elemento antes da foto, fora de aviso fixo no rodapé', async () => {
    const outcome = await auditor.audit(`${site.origin}/aviso-cookies`);
    if (!outcome.ok) throw new Error(outcome.error);
    const shot = outcome.screenshots.find((s) => s.ruleId === 'link-name');
    expect(shot).toBeDefined();
    // Cor do meio da foto: o link (verde), e não o aviso de cookies (azul) por cima dele.
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.setContent('<canvas></canvas>');
      const [r, g, b] = await page.evaluate(
        async (src) => {
          // Roda no navegador; os tipos do projeto são os do Node, sem o DOM.
          type Picture = { src: string; width: number; height: number; decode(): Promise<void> };
          type Canvas = {
            width: number;
            height: number;
            getContext(kind: '2d'): {
              drawImage(image: Picture, x: number, y: number): void;
              getImageData(x: number, y: number, w: number, h: number): { data: ArrayLike<number> };
            };
          };
          const dom = globalThis as unknown as {
            Image: new () => Picture;
            document: { querySelector(selector: string): Canvas };
          };
          const img = new dom.Image();
          img.src = src;
          await img.decode();
          const canvas = dom.document.querySelector('canvas');
          canvas.width = img.width;
          canvas.height = img.height;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0);
          return [...Array.from(ctx.getImageData(img.width / 2, img.height / 2, 1, 1).data)];
        },
        `data:image/jpeg;base64,${shot!.image.toString('base64')}`,
      );
      expect(g).toBeGreaterThan(200);
      expect(b).toBeLessThan(80);
      expect(r).toBeLessThan(80);
    } finally {
      await browser.close();
    }
  });

  it('página conforme não tem violações', async () => {
    const outcome = await auditor.audit(`${site.origin}/conforme`);
    if (!outcome.ok) throw new Error(outcome.error);
    expect(outcome.results.violations).toEqual([]);
    expect(countRules(outcome.results).passes).toBeGreaterThan(0);
  });

  it('acha o botão de alto contraste, clica e mede o contraste de novo', async () => {
    const outcome = await auditor.audit(`${site.origin}/alto-contraste`);
    if (!outcome.ok) throw new Error(outcome.error);
    expect(outcome.highContrast).toMatchObject({
      found: true,
      control: 'Alto contraste',
      controlFailsContrast: false,
      changed: true,
      before: 2,
      violations: 0,
      error: null,
    });
    expect(outcome.highContrast?.passes).toBeGreaterThan(0);
    // A página já no modo alto contraste vai para o visualizador.
    expect(outcome.highContrast?.html).toContain('<body class="contraste">');
    // A avaliação principal é a da página como ela abre.
    expect(outcome.results.violations.map((v) => v.id)).toContain('color-contrast');
  });

  it('lê a página como um leitor de tela, na ordem do documento', async () => {
    const outcome = await auditor.audit(`${site.origin}/leitor`);
    if (!outcome.ok) throw new Error(outcome.error);
    const said = outcome.screenReader!.items.map((i) => [i.kind, i.role, i.name]);
    expect(said).toEqual([
      ['landmark', 'navigation', 'Menu'],
      ['control', 'link', 'Início'],
      ['landmark', 'main', ''],
      ['heading', 'heading', 'Notícias'],
      ['text', 'text', 'Leia o'],
      ['control', 'link', 'edital'],
      ['text', 'text', 'até sexta.'],
      ['control', 'link', ''],
      ['control', 'checkbox', 'Aceito'],
      ['image', 'img', ''],
      ['list', 'list', ''],
      ['text', 'text', 'um'],
      ['text', 'text', 'dois'],
    ]);
    expect(outcome.screenReader!.items.find((i) => i.role === 'checkbox')?.states).toEqual([
      'marcado',
    ]);
    // O que o leitor diz de cada elemento com achado, pelo mesmo seletor.
    expect(outcome.screenReader!.bySelector['.vazio']).toMatchObject({ role: 'link', name: '' });
  });

  it('página sem botão de alto contraste fica registrada como não encontrado', async () => {
    const outcome = await auditor.audit(`${site.origin}/conforme`);
    if (!outcome.ok) throw new Error(outcome.error);
    expect(outcome.highContrast).toMatchObject({ found: false, error: null });
  });

  it('desafio antirrobô no próprio domínio, 404 disfarçado e login viram falha, sem auditar', async () => {
    const challenge = await auditor.audit(`${site.origin}/desafio-local`);
    expect(challenge.ok ? null : challenge.error).toMatch(/^Desafio antirrobô/);
    const gone = await auditor.audit(`${site.origin}/sumiu`);
    expect(gone.ok ? null : gone.error).toMatch(/^404 disfarçado/);
    const login = await auditor.audit(`${site.origin}/restrito`);
    expect(login.ok ? null : login.error).toMatch(/^A página exige login/);
  });

  it('segue o redirecionamento por script e espera o conteúdo que chega depois', async () => {
    const moved = await auditor.audit(`${site.origin}/redireciona-por-script`);
    if (!moved.ok) throw new Error(moved.error);
    expect(moved.finalUrl).toBe(`${site.origin}/conforme`);
    const late = await auditor.audit(`${site.origin}/conteudo-tardio`);
    if (!late.ok) throw new Error(late.error);
    expect(late.html).toContain('Conteúdo que chegou depois');
  });

  it('alto contraste: só "Contraste", escondido num menu e por filtro', async () => {
    const only = await auditor.audit(`${site.origin}/contraste-so`);
    if (!only.ok) throw new Error(only.error);
    expect(only.highContrast).toMatchObject({ found: true, detection: 'name', violations: 0 });
    const menu = await auditor.audit(`${site.origin}/contraste-menu`);
    if (!menu.ok) throw new Error(menu.error);
    expect(menu.highContrast).toMatchObject({ found: true, detection: 'hidden', changed: true });
    expect(menu.highContrast?.violations).toBe(0);
    const filter = await auditor.audit(`${site.origin}/contraste-filtro`);
    if (!filter.ok) throw new Error(filter.error);
    expect(filter.highContrast).toMatchObject({ found: true, changed: true, usesFilter: true });
  });

  it('widget que nunca deixa a rede ociosa: avalia depois do load e registra o recuo', async () => {
    const outcome = await auditor.audit(`${site.origin}/widget-sem-fim`);
    if (!outcome.ok) throw new Error(outcome.error);
    expect(outcome.loadState).toBe('load');
    const normal = await auditor.audit(`${site.origin}/conforme`);
    expect(normal.ok && normal.loadState).toBe('networkidle');
  });

  it('congela animações no estado final: fade não vira falso positivo de contraste', async () => {
    for (let i = 0; i < 3; i++) {
      const outcome = await auditor.audit(`${site.origin}/fade`);
      if (!outcome.ok) throw new Error(outcome.error);
      expect(outcome.results.violations.map((v) => v.id)).not.toContain('color-contrast');
    }
  });

  it('página que trava o navegador é interrompida, sem travar a coleta', async () => {
    const quick = createPlaywrightAuditor({
      userAgent: 'AuditoriaRF/1.0 (+teste)',
      throttle: new HostThrottle(),
      minIntervalMs: 0,
      navigationTimeoutMs: 5_000,
      analysisBudgetMs: 5_000,
    });
    try {
      const outcome = await quick.audit(`${site.origin}/trava`);
      expect(outcome.ok ? null : outcome.error).toMatch(/passou de 10 s e foi interrompida/);
    } finally {
      await quick.close();
    }
  });

  it('erro HTTP vira falha com o status', async () => {
    expect(await auditor.audit(`${site.origin}/erro`)).toEqual({
      ok: false,
      httpStatus: 500,
      error: 'A página respondeu HTTP 500.',
    });
  });

  it('falha de rede vira falha, após a tentativa extra', async () => {
    const outcome = await auditor.audit(await closedPortUrl());
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.error).toBe('Conexão recusada pelo servidor (net::ERR_CONNECTION_REFUSED).');
    }
  });

  it('URL que não é página HTML vira falha, sem auditar', async () => {
    const outcome = await auditor.audit(`${site.origin}/edital.pdf`);
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.error).toMatch(/não é uma página HTML|baixa um arquivo/);
  });

  it('página que termina fora do domínio da instituição vira falha, sem auditar o desafio', async () => {
    expect(await auditor.audit(`${site.origin}/bloqueado`, { domain: '127.0.0.1' })).toEqual({
      ok: false,
      httpStatus: 200,
      error:
        'A página redirecionou para localhost, fora do domínio da instituição (127.0.0.1): provável proteção contra robôs. A ferramenta não contorna bloqueios; o portal fica sem dado.',
    });
    // No próprio domínio, segue normal.
    expect((await auditor.audit(`${site.origin}/conforme`, { domain: '127.0.0.1' })).ok).toBe(true);
  });

  it('informa as versões usadas', async () => {
    const versions = await auditor.versions();
    expect(versions.axeVersion).toBe('4.13.0');
    // A versão registrada é a que o @axe-core/playwright injeta, a mesma fixada no package.json.
    expect(versions.axeVersion).toBe(AXE_VERSION);
    expect(versions.browserVersion).toMatch(/^Chromium \d+/);
    expect(versions.userAgent).toBe('AuditoriaRF/1.0 (+teste)');
  });
});

describe('describeFailure', () => {
  it.each([
    [
      'page.goto: net::ERR_NAME_NOT_RESOLVED at https://x',
      'Endereço não encontrado (falha de DNS) (net::ERR_NAME_NOT_RESOLVED).',
    ],
    [
      'page.goto: net::ERR_CERT_DATE_INVALID at https://x',
      'Certificado de segurança (TLS) inválido (net::ERR_CERT_DATE_INVALID).',
    ],
    ['page.goto: Download is starting', 'A URL baixa um arquivo em vez de abrir uma página.'],
    [
      "browserType.launch: Executable doesn't exist at /x/chrome",
      'O navegador do Playwright não abriu. Instale com: npx playwright install chromium.',
    ],
    ['Erro qualquer\ncom pilha', 'Erro qualquer'],
  ])('%s', (message, expected) => {
    expect(describeFailure(new Error(message), 30_000)).toBe(expected);
  });
});

describe('isTransientFailure', () => {
  it.each([
    'page.goto: net::ERR_CONNECTION_RESET',
    'page.content: Execution context was destroyed, most likely because of a navigation',
    'browser.newContext: Target page, context or browser has been closed',
    'page.goto: Page crashed',
  ])('tenta de novo: %s', (message) => {
    expect(isTransientFailure(new Error(message))).toBe(true);
  });

  it('não repete erro da página em si', () => {
    expect(isTransientFailure(new Error('axe: regra inválida'))).toBe(false);
  });
});

describe('navegador que cai', { timeout: 60_000 }, () => {
  it('abre outro navegador e a coleta continua', async () => {
    const opened: Browser[] = [];
    const resilient = createPlaywrightAuditor({
      userAgent: 'AuditoriaRF/1.0 (+teste)',
      throttle: new HostThrottle(),
      minIntervalMs: 0,
      launch: async () => {
        const browser = await chromium.launch();
        opened.push(browser);
        return browser;
      },
    });
    try {
      expect((await resilient.audit(`${site.origin}/conforme`)).ok).toBe(true);
      await opened[0]!.close(); // simula a queda do processo
      expect((await resilient.audit(`${site.origin}/conforme`)).ok).toBe(true);
      expect(opened).toHaveLength(2);
    } finally {
      await resilient.close();
    }
  });

  it('se o navegador não abre, tenta abrir de novo na página seguinte', async () => {
    let attempts = 0;
    const flaky = createPlaywrightAuditor({
      userAgent: 'UA',
      throttle: new HostThrottle(),
      minIntervalMs: 0,
      launch: async () => {
        attempts++;
        if (attempts === 1) throw new Error("browserType.launch: Executable doesn't exist");
        return chromium.launch();
      },
    });
    try {
      const first = await flaky.audit(`${site.origin}/conforme`);
      expect(first).toMatchObject({ ok: false });
      expect((await flaky.audit(`${site.origin}/conforme`)).ok).toBe(true);
    } finally {
      await flaky.close();
    }
  });
});
