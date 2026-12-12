import type { PageViewer, PageViewerMarker } from '@auditoria-rf/contracts';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { expectNoAxeViolations } from '../../test/axe';
import { publicRoutes } from '../../test/fixtures';
import { renderRoute, stubApi } from '../../test/render';

const marker = (over: Partial<PageViewerMarker>): PageViewerMarker => ({
  findingId: 10,
  number: 1,
  ruleId: 'image-alt',
  title: 'As imagens devem ter texto alternativo',
  description: 'Garante que elementos <img> tenham texto alternativo.',
  helpUrl: 'https://dequeuniversity.com/rules/axe/4.13/image-alt',
  wcagCriteria: '1.1.1',
  principle: 'perceivable',
  severity: 'critical',
  validation: 'confirmed',
  validationNote: null,
  validatedAutomatically: false,
  selector: 'img.logo',
  htmlSnippet: '<img class="logo" src="logo.png">',
  screenshotUrl: null,
  evidence: null,
  problemPages: 2,
  template: true,
  ...over,
});

const viewer: PageViewer = {
  institution: { id: 1, name: 'Instituto Federal do Triângulo Mineiro', acronym: 'IFTM' },
  collectionId: 7,
  collectedAt: '2026-09-12T10:00:00.000Z',
  viewport: { width: 1280, height: 800 },
  scope: 'confirmed',
  pages: [
    {
      pageId: 101,
      functionKey: 'home',
      url: 'https://iftm.edu.br/',
      status: 'done',
      error: null,
      previewUrl: '/api/v1/pages/101/preview',
      passesUrl: '/api/v1/pages/101/passes',
      screenReaderUrl: '/api/v1/pages/101/screen-reader',
      highContrast: null,
      markers: [
        marker({}),
        marker({
          findingId: 11,
          number: 2,
          ruleId: 'color-contrast',
          title: 'Os elementos devem ter contraste de cor suficiente',
          severity: 'moderate',
          selector: 'p.rodape',
          problemPages: 1,
          template: false,
        }),
      ],
    },
    {
      pageId: 102,
      functionKey: 'admission',
      url: 'https://iftm.edu.br/ingresso',
      status: 'done',
      error: null,
      previewUrl: '/api/v1/pages/102/preview',
      passesUrl: '/api/v1/pages/102/passes',
      screenReaderUrl: null,
      highContrast: null,
      markers: [marker({ findingId: 12 })],
    },
  ],
};

/** Simula a página dentro do quadro: mensagens com `source` = janela do iframe. */
function fromFrame(data: Record<string, unknown>) {
  const frame = document.querySelector('iframe')!;
  act(() => {
    window.dispatchEvent(
      new MessageEvent('message', {
        data: { source: 'auditoria-rf-preview', ...data },
        source: frame.contentWindow,
      }),
    );
  });
}

beforeEach(() => {
  // jsdom não mede nada: o quadro só aparece com o tamanho da área conhecido.
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private cb: ResizeObserverCallback) {}
      observe() {
        this.cb(
          [{ contentRect: { width: 640, height: 400 } } as ResizeObserverEntry],
          this as unknown as ResizeObserver,
        );
      }
      disconnect() {}
    },
  );
  stubApi(null, { routes: { ...publicRoutes, 'GET /public/institutions/1/pages': viewer } });
});

afterEach(() => vi.unstubAllGlobals());

describe('visualizador de páginas', () => {
  it('mostra a página salva num quadro isolado e a lista de problemas, sem violações', async () => {
    const { container } = renderRoute('/instituicoes/1/paginas');
    expect(
      await screen.findByRole('heading', {
        level: 1,
        name: 'Páginas do portal IFTM, com os problemas marcados',
      }),
    ).toBeTruthy();
    const frame = container.querySelector('iframe')!;
    expect(frame.getAttribute('src')).toBe('/api/v1/pages/101/preview');
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts');
    // 640 px de área para 1280 px de página: metade.
    expect(frame.style.transform).toBe('scale(0.5)');
    expect(screen.getByRole('heading', { name: 'Problemas nesta página (2)' })).toBeTruthy();
    expect(screen.getByLabelText('Página 1 de 2')).toBeTruthy();
    await expectNoAxeViolations(container);
  });

  it('manda as marcações quando o quadro fica pronto e destaca o problema escolhido na lista', async () => {
    const { router } = renderRoute('/instituicoes/1/paginas');
    await screen.findByRole('heading', { name: 'Problemas nesta página (2)' });
    const frame = document.querySelector('iframe')!;
    const post = vi.spyOn(frame.contentWindow!, 'postMessage');

    fromFrame({ type: 'ready' });
    expect(post).toHaveBeenCalledWith(
      {
        source: 'auditoria-rf',
        type: 'markers',
        items: [
          { id: 10, selector: 'img.logo', severity: 'critical', number: 1 },
          { id: 11, selector: 'p.rodape', severity: 'moderate', number: 2 },
        ],
      },
      '*',
    );

    await userEvent.click(
      screen.getByRole('button', { name: /2\. Os elementos devem ter contraste/ }),
    );
    expect(router.state.location.search).toBe('?pagina=101&achado=11');
    expect(post).toHaveBeenLastCalledWith({ source: 'auditoria-rf', type: 'select', id: 11 }, '*');
    expect(
      screen.getByRole('button', { name: /2\. Os elementos/ }).getAttribute('aria-current'),
    ).toBe('true');
    expect(screen.getByRole('region', { name: 'Detalhes do problema 2' })).toBeTruthy();
    expect(screen.getByText('Aparece em 1 de 2 páginas avaliadas deste portal.')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe(
      'Problema 2 de 2: Os elementos devem ter contraste de cor suficiente',
    );
  });

  it('clique numa caixa do quadro abre os detalhes e leva o foco para eles', async () => {
    renderRoute('/instituicoes/1/paginas');
    await screen.findByRole('heading', { name: 'Problemas nesta página (2)' });
    fromFrame({ type: 'ready' });
    fromFrame({ type: 'select', id: 10 });
    const heading = await screen.findByRole('heading', {
      name: 'As imagens devem ter texto alternativo',
      level: 3,
    });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect(screen.getByText('Problema de template')).toBeTruthy();
    expect(screen.getByText(/80% ou mais: vem do modelo do site/)).toBeTruthy();
  });

  it('mensagem que não vem do quadro é ignorada', async () => {
    renderRoute('/instituicoes/1/paginas');
    await screen.findByRole('heading', { name: 'Problemas nesta página (2)' });
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: { source: 'auditoria-rf-preview', type: 'select', id: 10 },
          source: window,
        }),
      );
    });
    expect(screen.queryByRole('region', { name: /Detalhes do problema/ })).toBeNull();
  });

  it('elemento que o quadro não achou fica sem marcação, com o motivo', async () => {
    renderRoute('/instituicoes/1/paginas?achado=11');
    await screen.findByRole('region', { name: 'Detalhes do problema 2' });
    fromFrame({ type: 'ready' });
    fromFrame({
      type: 'resolved',
      results: [
        { id: 10, status: 'found' },
        { id: 11, status: 'missing' },
      ],
    });
    expect(screen.getByText('sem marcação')).toBeTruthy();
    expect(screen.getByText(/Não foi possível localizar o elemento na página salva/)).toBeTruthy();
  });

  it('navega entre as páginas do portal; o link de um achado abre a página dele', async () => {
    const { router } = renderRoute('/instituicoes/1/paginas?achado=12');
    expect(await screen.findByLabelText('Página 2 de 2')).toBeTruthy();
    expect(document.querySelector('iframe')!.getAttribute('src')).toBe('/api/v1/pages/102/preview');
    await userEvent.click(screen.getByRole('button', { name: 'Página anterior: Página inicial' }));
    expect(router.state.location.search).toBe('?pagina=101');
    expect(await screen.findByLabelText('Página 1 de 2')).toBeTruthy();
    await userEvent.selectOptions(screen.getByLabelText('Página 1 de 2'), '102');
    expect(router.state.location.search).toBe('?pagina=102');
  });

  it('página que falhou mostra o motivo no lugar do quadro', async () => {
    stubApi(null, {
      routes: {
        ...publicRoutes,
        'GET /public/institutions/1/pages': {
          ...viewer,
          pages: [
            {
              ...viewer.pages[0]!,
              status: 'failed',
              previewUrl: null,
              error: 'Tempo esgotado.',
              markers: [],
            },
          ],
        },
      },
    });
    renderRoute('/instituicoes/1/paginas');
    expect(await screen.findByText('Esta página não foi avaliada')).toBeTruthy();
    expect(screen.getByText('Tempo esgotado.')).toBeTruthy();
    expect(document.querySelector('iframe')).toBeNull();
  });

  it('agrupa os problemas por tipo; o grupo do problema escolhido abre', async () => {
    renderRoute('/instituicoes/1/paginas?achado=11');
    await screen.findByRole('heading', { name: 'Problemas nesta página (2)' });
    expect(
      screen.getByRole('heading', { name: 'Problemas desta página, por tipo (2)' }),
    ).toBeTruthy();
    const contrast = screen
      .getByText('Os elementos devem ter contraste de cor suficiente', { selector: 'summary span' })
      .closest('details')!;
    const images = screen
      .getByText('As imagens devem ter texto alternativo', { selector: 'summary span' })
      .closest('details')!;
    expect(contrast.open).toBe(true);
    expect(images.open).toBe(false);
    expect(images.querySelector('summary')!.textContent).toContain('1 item');
  });

  it('leitor de tela simulado: diz o que o leitor fala do achado e percorre a página', async () => {
    stubApi(null, {
      routes: {
        ...publicRoutes,
        'GET /public/institutions/1/pages': viewer,
        'GET /pages/101/screen-reader': {
          items: [
            { kind: 'landmark', role: 'navigation', name: 'Menu', selector: 'nav' },
            { kind: 'heading', role: 'heading', name: 'Notícias', level: 2, selector: 'h2' },
            { kind: 'image', role: 'img', name: '', selector: 'img.logo' },
            {
              kind: 'control',
              role: 'link',
              name: 'Mais notícias',
              states: [],
              selector: 'a.mais',
            },
          ],
          bySelector: {
            'img.logo': {
              kind: 'image',
              role: 'img',
              name: '',
              selector: 'img.logo',
              hidden: false,
            },
          },
          truncated: false,
        },
      },
    });
    const { container } = renderRoute('/instituicoes/1/paginas?pagina=101&achado=10');
    expect(await screen.findByText('O leitor de tela diz (simulação)')).toBeTruthy();
    expect(screen.getByText(/Só o papel, sem nome/)).toBeTruthy();
    const frame = document.querySelector('iframe')!;
    const post = vi.spyOn(frame.contentWindow!, 'postMessage');
    fromFrame({ type: 'ready' });

    await userEvent.click(screen.getByText('Leitor de tela (simulação)'));
    await userEvent.click(screen.getByRole('button', { name: 'Títulos (1)' }));
    await userEvent.click(screen.getByRole('button', { name: 'título nível 2, Notícias' }));
    expect(post).toHaveBeenLastCalledWith(
      { source: 'auditoria-rf', type: 'focus', selector: 'h2' },
      '*',
    );
    expect(screen.getByRole('status').textContent).toBe('1 de 1: título nível 2, Notícias');

    await userEvent.click(screen.getByRole('button', { name: 'Tudo (4)' }));
    await userEvent.click(screen.getByRole('button', { name: 'navegação, Menu' }));
    await userEvent.keyboard('{ArrowDown}');
    expect(document.activeElement?.textContent).toBe('título nível 2, Notícias');
    await userEvent.keyboard('{ArrowDown}');
    expect(document.activeElement?.textContent).toBe('imagemsem nome');
    await expectNoAxeViolations(container);
  });

  it('o que passou: lista as regras aprovadas e marca os elementos em verde', async () => {
    stubApi(null, {
      routes: {
        ...publicRoutes,
        'GET /public/institutions/1/pages': viewer,
        'GET /pages/101/passes': {
          pageId: 101,
          rules: [
            {
              ruleId: 'html-has-lang',
              title: 'O elemento <html> deve ter um atributo lang',
              wcagCriteria: '3.1.1',
              helpUrl: 'https://dequeuniversity.com/rules/axe/4.13/html-has-lang',
              count: 1,
              nodes: [{ selector: 'html', html: '<html lang="pt-BR">' }],
            },
            {
              ruleId: 'link-name',
              title: 'Os links devem ter texto discernível',
              wcagCriteria: '2.4.4, 4.1.2',
              helpUrl: 'https://dequeuniversity.com/rules/axe/4.13/link-name',
              count: 2,
              nodes: [
                { selector: 'a.menu', html: '<a class="menu">' },
                { selector: 'a.rodape', html: '<a class="rodape">' },
              ],
            },
          ],
        },
      },
    });
    const { container } = renderRoute('/instituicoes/1/paginas');
    await screen.findByRole('heading', { name: 'Problemas nesta página (2)' });
    const frame = document.querySelector('iframe')!;
    const post = vi.spyOn(frame.contentWindow!, 'postMessage');
    fromFrame({ type: 'ready' });

    await userEvent.click(screen.getByText('O que passou nesta página'));
    const show = await screen.findByRole('button', {
      name: 'Mostrar na página: Os links devem ter texto discernível',
    });
    expect(screen.getByRole('table', { name: /Regras aprovadas/ })).toBeTruthy();
    await userEvent.click(show);
    expect(post).toHaveBeenLastCalledWith(
      {
        source: 'auditoria-rf',
        type: 'passes',
        items: [{ selector: 'a.menu' }, { selector: 'a.rodape' }],
      },
      '*',
    );
    expect(show.getAttribute('aria-pressed')).toBe('true');
    fromFrame({ type: 'passes-resolved', shown: 2 });
    expect(screen.getByRole('status').textContent).toBe(
      '2 elementos aprovados marcados em verde: Os links devem ter texto discernível',
    );
    await expectNoAxeViolations(container);

    await userEvent.click(show);
    expect(post).toHaveBeenLastCalledWith(
      { source: 'auditoria-rf', type: 'passes', items: [] },
      '*',
    );
  });

  it('mostra o resultado do modo alto contraste do portal, à parte', async () => {
    const withContrast: PageViewer = {
      ...viewer,
      scope: 'all',
      pages: [
        {
          ...viewer.pages[0]!,
          highContrast: {
            found: true,
            control: 'Alto contraste',
            controlFailsContrast: true,
            changed: true,
            before: 12,
            violations: 3,
            passes: 80,
            incomplete: 0,
            failing: [{ selector: 'a.rodape', html: '<a class="rodape">Contato</a>' }],
            error: null,
          },
        },
        viewer.pages[1]!,
      ],
    };
    stubApi(null, {
      routes: { ...publicRoutes, 'GET /public/institutions/1/pages': withContrast },
    });
    const { container } = renderRoute('/instituicoes/1/paginas');
    const note = await screen.findByRole('region', { name: 'Modo alto contraste do portal' });
    expect(note.textContent).toContain('Ainda reprova');
    expect(note.textContent).toContain(
      '12 elementos na página normal, 3 elementos no modo alto contraste',
    );
    expect(note.textContent).toContain('O próprio botão reprova em contraste');
    await expectNoAxeViolations(container);
  });

  it('alterna entre a página padrão e a do modo alto contraste, com os reprovados marcados', async () => {
    const withContrast: PageViewer = {
      ...viewer,
      scope: 'all',
      pages: [
        {
          ...viewer.pages[0]!,
          highContrast: {
            found: true,
            control: 'Alto contraste',
            controlFailsContrast: false,
            changed: true,
            before: 5,
            violations: 1,
            passes: 80,
            incomplete: 0,
            failing: [{ selector: 'a.rodape', html: '<a class="rodape">Contato</a>' }],
            error: null,
            previewUrl: '/api/v1/pages/101/preview?modo=alto-contraste',
          },
        },
        viewer.pages[1]!,
      ],
    };
    stubApi(null, {
      routes: { ...publicRoutes, 'GET /public/institutions/1/pages': withContrast },
    });
    const { container } = renderRoute('/instituicoes/1/paginas');
    await screen.findByRole('heading', { name: 'Problemas nesta página (2)' });
    await userEvent.click(screen.getByRole('radio', { name: 'Alto contraste do portal' }));
    const frame = container.querySelector('iframe')!;
    expect(frame.getAttribute('src')).toBe('/api/v1/pages/101/preview?modo=alto-contraste');
    const post = vi.spyOn(frame.contentWindow!, 'postMessage');
    fromFrame({ type: 'ready' });
    expect(post).toHaveBeenCalledWith(
      {
        source: 'auditoria-rf',
        type: 'markers',
        items: [{ id: 1, selector: 'a.rodape', severity: 'critical', number: 1 }],
      },
      '*',
    );
    expect(
      screen.getByRole('heading', { name: 'Ainda reprovados no alto contraste (1)' }),
    ).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: '1. <a> Contato' }));
    expect(post).toHaveBeenLastCalledWith({ source: 'auditoria-rf', type: 'select', id: 1 }, '*');
    await expectNoAxeViolations(container);

    await userEvent.click(screen.getByRole('radio', { name: 'Padrão' }));
    expect(container.querySelector('iframe')!.getAttribute('src')).toBe(
      '/api/v1/pages/101/preview',
    );
  });

  it('link sem nome: explica o motivo e mostra a foto da coleta', async () => {
    const linkViewer: PageViewer = {
      ...viewer,
      pages: [
        {
          ...viewer.pages[0]!,
          markers: [
            marker({
              ruleId: 'link-name',
              title: 'Os links devem ter texto discernível',
              htmlSnippet: '<a href="/noticias" class="btn"><img src="mais-noticias.png"></a>',
              screenshotUrl: '/api/v1/findings/10/screenshot',
            }),
          ],
        },
        viewer.pages[1]!,
      ],
    };
    stubApi(null, { routes: { ...publicRoutes, 'GET /public/institutions/1/pages': linkViewer } });
    const { container } = renderRoute('/instituicoes/1/paginas?achado=10');
    expect(await screen.findByText(/é só uma imagem sem texto alternativo/)).toBeTruthy();
    expect(screen.getByText('Foto tirada na coleta (com os scripts do portal)')).toBeTruthy();
    await expectNoAxeViolations(container);
  });

  it('nas páginas da coleta, o auditor confirma ou marca falso positivo no próprio painel', async () => {
    stubApi(
      { id: 1, email: 'a@iftm.edu.br', name: 'Auditora' },
      {
        routes: {
          ...publicRoutes,
          'GET /collections/7/institutions/1/pages': {
            ...viewer,
            scope: 'all',
            pages: viewer.pages.map((p) => ({
              ...p,
              markers: p.markers.map((m) => ({ ...m, validation: 'pending' })),
            })),
          },
        },
      },
    );
    renderRoute('/coletas/7/instituicoes/1/paginas?achado=11');
    expect(
      await screen.findByRole('button', {
        name: 'Marcar como falso positivo: Os elementos devem ter contraste de cor suficiente (p.rodape)',
      }),
    ).toBeTruthy();
    // Regra objetiva (imagem sem texto alternativo): só confirmar, com o motivo (ADR 0025).
    await userEvent.click(screen.getByRole('button', { name: 'Problema anterior' }));
    expect(
      await screen.findByRole('button', {
        name: 'Confirmar: As imagens devem ter texto alternativo (img.logo)',
      }),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Marcar como falso positivo/ })).toBeNull();
    expect(screen.getByText(/Verificação objetiva do código/)).toBeTruthy();
  });
});
