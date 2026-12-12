import type { InspectionFindings, InspectionPortal } from '@auditoria-rf/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { expectNoAxeViolations } from '../../test/axe';
import { publicRoutes } from '../../test/fixtures';
import { renderRoute, stubApi } from '../../test/render';

const auditor = { id: 1, email: 'a@iftm.edu.br', name: 'Auditora' };
const portal = (overrides: Partial<InspectionPortal> = {}): InspectionPortal => ({
  institutionId: 1,
  acronym: 'IFTM',
  name: 'Instituto Federal do Triângulo Mineiro',
  domain: 'iftm.edu.br',
  pagesEvaluated: 2,
  findings: { problems: 2, confirmed: 1, falsePositive: 0, pending: 1 },
  tasks: { done: 1, total: 2 },
  assistive: { done: 0, total: 2 },
  status: 'in_progress',
  ...overrides,
});
const summary = (sample: InspectionPortal[], extra = {}) => ({
  collection: { id: 5, finishedAt: '2026-09-12T15:00:00.000Z', status: 'partial' },
  sample,
  candidates: [{ institutionId: 3, acronym: 'IFG', name: 'Instituto Federal de Goiás' }],
  withoutData: [{ institutionId: 4, acronym: 'IFBA' }],
  ...extra,
});
const problem = (id: number, overrides = {}) => ({
  findingId: id,
  fingerprint: `fp${id}`,
  ruleId: 'image-alt',
  title: 'Imagens devem ter texto alternativo',
  description: 'Certifique-se de que elementos <img> tenham texto alternativo',
  helpUrl: 'https://dequeuniversity.com/rules/axe/4.13/image-alt',
  wcagCriteria: '1.1.1',
  principle: 'perceivable',
  severity: 'critical',
  template: false,
  pages: 1,
  occurrences: 1,
  validation: 'pending',
  validationNote: null,
  validatedInBatch: false,
  validatedAutomatically: false,
  example: {
    findingId: id,
    pageUrl: 'https://iftm.edu.br',
    selector: 'img',
    htmlSnippet: '<img src="a.png">',
    screenshotUrl: null,
    evidence: null,
  },
  ...overrides,
});
const findings: InspectionFindings = {
  counts: { problems: 2, confirmed: 1, falsePositive: 0, pending: 1, automatic: 3 },
  groups: [
    {
      kind: 'template',
      page: null,
      problems: [
        problem(10, {
          ruleId: 'color-contrast',
          title: 'Elementos devem ter contraste de cor suficiente',
          severity: 'moderate',
          template: true,
          pages: 2,
          occurrences: 2,
          validation: 'confirmed',
        }),
      ] as never,
    },
    {
      kind: 'page',
      page: { id: 7, url: 'https://iftm.edu.br', functionKey: 'home' },
      problems: [
        problem(11, {
          // Regra que depende de interpretação: admite falso positivo (ADR 0025).
          ruleId: 'image-redundant-alt',
          example: {
            findingId: 11,
            pageUrl: 'https://iftm.edu.br',
            selector: 'main img',
            htmlSnippet: '<img src="b.png">',
            screenshotUrl: '/api/v1/findings/11/screenshot',
            evidence: null,
          },
        }),
      ] as never,
    },
  ],
};
const base = {
  ...publicRoutes,
  'GET /collections/5/inspection-summary': summary([
    portal(),
    portal({ institutionId: 2, acronym: 'IFSULDEMINAS', status: 'not_started' }),
  ]),
};

describe('portais em inspeção (3.0)', () => {
  it('lista a subamostra e inclui portais avaliados', async () => {
    let body: unknown;
    stubApi(auditor, {
      routes: {
        ...base,
        'PUT /collections/5/inspection-sample': (init: RequestInit | undefined) => {
          body = JSON.parse(String(init?.body));
          return Response.json(summary([portal()]));
        },
      },
    });
    const { container } = renderRoute('/inspecao/5');
    const table = await screen.findByRole('table', { name: 'Portais da subamostra' });
    expect(within(table).getAllByRole('row')).toHaveLength(3);
    expect(
      screen.getByRole('link', { name: 'Continuar inspeção do IFTM' }).getAttribute('href'),
    ).toBe('/inspecao/5/1/validacao');
    expect(screen.getByText(/IFBA não entra na inspeção/)).toBeTruthy();
    await expectNoAxeViolations(container);

    await userEvent.click(screen.getByRole('checkbox', { name: /IFG/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Incluir na subamostra' }));
    await waitFor(() => expect(body).toEqual({ institutionIds: [1, 2, 3] }));
  });
});

describe('portal: contexto, abas e validação (3.3)', () => {
  it('h1 com o nome do portal, abas com contagem e falso positivo com justificativa', async () => {
    let incompleteCalls = 0;
    const incompleteResponse = {
      pagesWithoutResults: 0,
      rules: [
        {
          ruleId: 'color-contrast',
          title: 'Os elementos devem ter contraste de cor suficiente',
          helpUrl: 'https://dequeuniversity.com/rules/axe/4.13/color-contrast',
          wcagCriteria: '1.4.3',
          nodesTotal: 31,
          pages: 2,
          nodes: [
            {
              pageUrl: 'https://iftm.edu.br',
              functionKey: 'home',
              selector: '.banner p',
              htmlSnippet: '<p>Inscrições abertas</p>',
              reason:
                'A cor de fundo do elemento não pôde ser determinada devido a uma imagem de fundo',
            },
          ],
        },
      ],
    };
    let patched: unknown;
    stubApi(auditor, {
      routes: {
        ...base,
        'GET /collections/5/institutions/1/findings': findings,
        'GET /collections/5/institutions/1/incomplete': () => {
          incompleteCalls++;
          return Response.json(incompleteResponse);
        },
        'PATCH /findings/11/validation': (init: RequestInit | undefined) => {
          patched = JSON.parse(String(init?.body));
          return Response.json({ finding: {} });
        },
      },
    });
    const { container } = renderRoute('/inspecao/5/1');
    await screen.findByRole('heading', {
      level: 1,
      name: 'Instituto Federal do Triângulo Mineiro (IFTM)',
    });
    expect(document.title).toBe('Validação de achados — IFTM · Auditoria RF');
    // O índice redireciona para a aba de validação (o layout remonta com a nova rota).
    await waitFor(() =>
      expect(
        within(screen.getByRole('navigation', { name: 'Atividades do portal' }))
          .getByRole('link', { name: 'Validação de achados: 1 pendente' })
          .getAttribute('aria-current'),
      ).toBe('page'),
    );
    const tabs = screen.getByRole('navigation', { name: 'Atividades do portal' });
    expect(within(tabs).getByRole('link', { name: 'Tarefas-alvo: 1 de 2' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Próximo portal: IFSULDEMINAS' })).toBeTruthy();

    const sections = await screen.findAllByRole('heading', { level: 2 });
    expect(sections[0]!.textContent).toContain('Em todas as páginas (template)');
    // Verificações que o axe não decidiu: só leitura, com o motivo em português.
    const incomplete = await screen.findByRole('region', {
      name: /Verificações que o axe não decidiu/,
    });
    expect(within(incomplete).getByText('31 elementos')).toBeTruthy();
    expect(
      within(incomplete).getByText(
        'A cor de fundo do elemento não pôde ser determinada devido a uma imagem de fundo',
      ),
    ).toBeTruthy();
    expect(within(incomplete).getByText('Mostrando 1 de 31.')).toBeTruthy();
    expect(within(incomplete).queryByRole('button', { name: /Confirmar/ })).toBeNull();
    await expectNoAxeViolations(container);

    // Filtros por regra e severidade, para não percorrer 100+ problemas um a um.
    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: 'Regra' }),
      'color-contrast',
    );
    expect(screen.getByText('1 de 2 problemas exibidos')).toBeTruthy();
    expect(screen.getByRole('heading', { name: /template/ })).toBeTruthy();
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Severidade' }), 'critical');
    expect(screen.getByText('0 de 2 problemas exibidos')).toBeTruthy();
    expect(screen.getByText('Nenhum problema com esses filtros.')).toBeTruthy();
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Regra' }), '');
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Severidade' }), '');
    expect(screen.queryByText(/problemas exibidos/)).toBeNull();
    // Regras objetivas confirmadas pelo sistema ficam fora da lista (ADR 0026).
    expect(screen.getByText(/3 problemas de regras objetivas já foram confirmados/)).toBeTruthy();

    await userEvent.click(screen.getByRole('checkbox', { name: 'Mostrar só os pendentes' }));
    expect(screen.getByText('1 de 2 problemas exibidos')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: /template/ })).toBeNull();
    expect(screen.getByText('main img').tagName).toBe('CODE');

    const toggle = screen.getByRole('button', {
      name: 'Marcar como falso positivo: Imagens devem ter texto alternativo (main img)',
    });
    await userEvent.click(toggle);
    const form = within(document.getElementById(toggle.getAttribute('aria-controls')!)!);
    const register = form.getByRole('button', { name: 'Registrar falso positivo' });
    expect((register as HTMLButtonElement).disabled).toBe(true);
    // O botão desabilitado se explica: o mínimo e o máximo aparecem no rótulo e no campo.
    const justification = form.getByLabelText(/ao menos 10 caracteres/) as HTMLTextAreaElement;
    expect(justification.maxLength).toBe(1000);
    await userEvent.type(
      form.getByLabelText(/Justificativa/),
      'Imagem decorativa com alt vazio correto.',
    );
    await userEvent.click(register);
    await waitFor(() =>
      expect(patched).toEqual({
        validation: 'false_positive',
        note: 'Imagem decorativa com alt vazio correto.',
      }),
    );
    // Salvar a validação não relê o resultado do axe das páginas (não muda depois da coleta).
    expect(incompleteCalls).toBe(1);
  });
});

describe('confirmação em lote por regra (ADR 0019)', () => {
  it('escolhida a regra, confirma os pendentes dela depois de perguntar', async () => {
    let sent: unknown;
    stubApi(auditor, {
      routes: {
        ...base,
        'GET /collections/5/institutions/1/findings': findings,
        'GET /collections/5/institutions/1/incomplete': { pagesWithoutResults: 0, rules: [] },
        'POST /collections/5/institutions/1/rule-validations': (init: RequestInit | undefined) => {
          sent = JSON.parse(String(init?.body));
          return Response.json({ confirmed: 1 });
        },
      },
    });
    const { container } = renderRoute('/inspecao/5/1/validacao');
    await screen.findAllByRole('heading', { level: 2 });
    // Regra só com confirmados: nada a fazer em lote.
    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: 'Regra' }),
      'color-contrast',
    );
    expect(screen.queryByRole('button', { name: /pendente/ })).toBeNull();

    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: 'Regra' }),
      'image-redundant-alt',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Confirmar o pendente desta regra' }));
    await waitFor(() => expect(document.activeElement?.tagName).toBe('P'));
    expect(document.activeElement?.textContent).toContain(
      'Fica registrado como confirmação em lote',
    );
    await expectNoAxeViolations(container);
    await userEvent.click(screen.getByRole('button', { name: 'Sim, confirmar 1' }));
    await waitFor(() => expect(sent).toEqual({ ruleId: 'image-redundant-alt' }));
    expect(await screen.findByText('1 problema confirmado em lote.')).toBeTruthy();
  });
});

describe('tarefas-alvo (3.1)', () => {
  it('interrompida exige heurística, severidade e observação; envia o registro completo', async () => {
    let saved: Record<string, unknown> | undefined;
    stubApi(auditor, {
      routes: {
        ...base,
        'GET /collections/5/institutions/1/tasks': {
          tasks: [
            {
              task: {
                id: 1,
                title: 'Contato institucional',
                description: 'Encontrar um canal de contato.',
                functionKey: 'home',
                active: true,
              },
              inspection: null,
              targetUrl: null,
            },
            {
              task: {
                id: 2,
                title: 'Edital do processo seletivo',
                description: 'Encontrar o edital vigente.',
                functionKey: 'admission',
                active: true,
              },
              inspection: null,
              targetUrl: null,
            },
          ],
        },
        'POST /task-inspections': (init: RequestInit | undefined) => {
          saved = JSON.parse(String(init?.body));
          return Response.json({ inspection: {} });
        },
      },
    });
    const { container } = renderRoute('/inspecao/5/1/tarefas');
    await screen.findByRole('heading', { level: 2, name: 'Encontrar um canal de contato.' });
    await expectNoAxeViolations(container);
    // Iniciar mostra o resumo; contar à mão abre a página inicial e liga o cronômetro.
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    await userEvent.click(screen.getByRole('button', { name: /^Iniciar/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Contar à mão' }));
    expect(open).toHaveBeenCalledWith('https://iftm.edu.br', 'auditoria-rf-portal');
    open.mockRestore();

    for (let i = 0; i < 3; i++)
      await userEvent.click(screen.getByRole('button', { name: 'Registrar uma interação' }));
    await userEvent.type(screen.getByLabelText('Próximo passo'), 'Institucional');
    await userEvent.click(screen.getByRole('button', { name: 'Registrar passo' }));
    await userEvent.click(
      screen.getByRole('radio', { name: 'Interrompida — o objetivo não foi alcançado' }),
    );
    const submit = screen.getByRole('button', {
      name: 'Salvar e ir para: Edital do processo seletivo',
    });
    expect((submit as HTMLButtonElement).disabled).toBe(true);

    await userEvent.click(
      screen.getByRole('radio', { name: /^H2 — correspondência com o mundo real/ }),
    );
    // A opção escolhida mostra um exemplo; ausência de conteúdo não é heurística (ADR 0029).
    expect(screen.getByText(/^Ex\.: O contato está em/)).toBeTruthy();
    expect(screen.getByRole('radio', { name: /^Informação ausente no portal/ })).toBeTruthy();
    await userEvent.click(screen.getByRole('radio', { name: 'Moderado' }));
    await userEvent.type(screen.getByLabelText(/Observação do avaliador/), 'Contato só no rodapé.');
    // Profundidade fora do que a API aceita (inteiro de 0 a 50) é ajustada no campo.
    const depth = screen.getByLabelText(/Profundidade/);
    await userEvent.clear(depth);
    await userEvent.type(depth, '2.5');
    await userEvent.tab();
    expect((depth as HTMLInputElement).value).toBe('2');
    await userEvent.clear(depth);
    await userEvent.type(depth, '75');
    await userEvent.tab();
    expect((depth as HTMLInputElement).value).toBe('50');
    await userEvent.click(submit);
    await waitFor(() =>
      expect(saved).toMatchObject({
        collectionId: 5,
        institutionId: 1,
        taskId: 1,
        result: 'interrupted',
        interactions: 3,
        depth: 50,
        path: ['Institucional'],
        heuristic: 'H2',
        severity: 'moderate',
        note: 'Contato só no rodapé.',
      }),
    );
  });
});

describe('verificação assistiva (3.2)', () => {
  it('barreira exige severidade e observação', async () => {
    let saved: unknown;
    const checks = ['keyboard', 'screen_reader', 'zoom_200', 'captions', 'contrast'].map(
      (kind) => ({ kind, state: 'pending', severity: null, note: null }),
    );
    stubApi(auditor, {
      routes: {
        ...base,
        'GET /collections/5/institutions/1/assistive-checks': {
          pages: [
            { id: 7, url: 'https://iftm.edu.br', functionKey: 'home', checks },
            { id: 8, url: 'https://iftm.edu.br/ingresso', functionKey: 'admission', checks },
          ],
        },
        'PUT /assistive-checks/7/keyboard': (init: RequestInit | undefined) => {
          saved = JSON.parse(String(init?.body));
          return Response.json({ check: {} });
        },
        'PUT /assistive-checks/7/captions': (init: RequestInit | undefined) => {
          autosaved = JSON.parse(String(init?.body));
          return Response.json({ check: {} });
        },
      },
    });
    let autosaved: unknown;
    const { container } = renderRoute('/inspecao/5/1/verificacao');
    const keyboard = await screen.findByRole('listitem', { name: 'Navegação apenas por teclado' });
    expect(
      screen
        .getByRole('link', { name: 'Abrir a página em verificação (nova janela)' })
        .getAttribute('href'),
    ).toBe('https://iftm.edu.br');
    expect(screen.getByText(/Página 1 de 2 · 0 de 5 verificações registradas/)).toBeTruthy();
    await expectNoAxeViolations(container);

    // "Não se aplica" e "Conforme" salvam ao escolher.
    const captions = screen.getByRole('listitem', { name: 'Legendas e alternativas em texto' });
    await userEvent.click(within(captions).getByRole('radio', { name: 'Não se aplica' }));
    await waitFor(() =>
      expect(autosaved).toEqual({ state: 'not_applicable', severity: null, note: '' }),
    );
    expect(await within(captions).findByText('Salvo')).toBeTruthy();

    // Barreira não salva ao escolher: espera severidade e descrição.
    await userEvent.click(within(keyboard).getByRole('radio', { name: 'Barreira' }));
    expect(saved).toBeUndefined();
    const save = within(keyboard).getByRole('button', { name: 'Salvar barreira' });
    expect((save as HTMLButtonElement).disabled).toBe(true);
    await userEvent.click(within(keyboard).getByRole('radio', { name: 'Crítico' }));
    await userEvent.type(
      within(keyboard).getByLabelText('Descreva a barreira (obrigatório)'),
      'Menu não recebe foco.',
    );
    await userEvent.click(save);
    await waitFor(() =>
      expect(saved).toEqual({
        state: 'barrier',
        severity: 'critical',
        note: 'Menu não recebe foco.',
      }),
    );
  });
});

describe('gravação automática da tarefa-alvo (ADR 0027)', () => {
  const tasks = {
    tasks: [
      {
        task: {
          id: 1,
          title: 'Contato institucional',
          description: 'Encontrar um canal de contato.',
          functionKey: 'home',
          active: true,
        },
        inspection: null,
        targetUrl: 'https://iftm.edu.br/contato',
      },
    ],
  };
  const recording = (over: Record<string, unknown>) => ({
    recording: {
      taskId: 1,
      running: true,
      seconds: 12,
      interactions: 2,
      depth: 1,
      path: [
        { url: 'https://iftm.edu.br/', title: 'Início' },
        { url: 'https://iftm.edu.br/institucional', title: 'Institucional' },
      ],
      endedReason: null,
      ...over,
    },
  });

  it('grava no navegador do sistema e, ao chegar, preenche tempo, cliques, profundidade e caminho', async () => {
    let started: unknown;
    stubApi(auditor, {
      routes: {
        ...base,
        'GET /collections/5/institutions/1/tasks': tasks,
        'GET /task-recordings/current': { recording: null },
        'POST /task-recordings': (init: RequestInit | undefined) => {
          started = JSON.parse(String(init?.body));
          return Response.json(recording({}), { status: 201 });
        },
        'POST /task-recordings/current/stop': () => {
          return Response.json(
            recording({
              running: false,
              seconds: 40,
              interactions: 4,
              depth: 2,
              endedReason: 'stopped',
            }),
          );
        },
        'DELETE /task-recordings/current': () => new Response(null, { status: 204 }),
      },
    });
    const { container } = renderRoute('/inspecao/5/1/tarefas');
    await screen.findByRole('heading', { level: 2, name: 'Encontrar um canal de contato.' });
    await userEvent.click(screen.getByRole('button', { name: /^Iniciar/ }));
    expect(screen.getByText('https://iftm.edu.br/contato')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: /Começar gravando/ }));
    expect(started).toEqual({ collectionId: 5, institutionId: 1, taskId: 1 });

    expect(await screen.findByText('Gravando no navegador do sistema')).toBeTruthy();
    expect(screen.getByText('0:12')).toBeTruthy();
    expect(
      (screen.getByRole('button', { name: 'Registrar uma interação' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    await expectNoAxeViolations(container);

    await userEvent.click(screen.getByRole('button', { name: 'Cheguei' }));
    await waitFor(() => expect(screen.queryByText('Gravando no navegador do sistema')).toBeNull());
    expect(screen.getByText('0:40')).toBeTruthy();
    expect((screen.getByLabelText(/Profundidade/) as HTMLInputElement).value).toBe('2');
    expect(screen.getByText('Institucional')).toBeTruthy();
  });

  it('sem tela no servidor, explica e deixa contar à mão', async () => {
    stubApi(auditor, {
      routes: {
        ...base,
        'GET /collections/5/institutions/1/tasks': tasks,
        'GET /task-recordings/current': { recording: null },
        'POST /task-recordings': () =>
          Response.json(
            { error: { code: 'NO_DISPLAY', message: 'Este computador não tem tela.' } },
            { status: 409 },
          ),
      },
    });
    renderRoute('/inspecao/5/1/tarefas');
    await screen.findByRole('heading', { level: 2, name: 'Encontrar um canal de contato.' });
    await userEvent.click(screen.getByRole('button', { name: /^Iniciar/ }));
    await userEvent.click(screen.getByRole('button', { name: /Começar gravando/ }));
    expect((await screen.findByRole('alert')).textContent).toBe('Este computador não tem tela.');
    expect(screen.getByRole('button', { name: 'Contar à mão' })).toBeTruthy();
  });
});
