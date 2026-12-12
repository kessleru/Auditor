import type { Browser, BrowserContext, Page } from 'playwright';

/**
 * Gravador da tarefa-alvo (ADR 0027). Abre o portal num navegador visível e conta, sem o auditor
 * precisar anotar:
 * - interação = clique (ou Enter/espaço, que o navegador transforma em clique) em algo clicável,
 *   escolha numa lista (`select`) ou envio de formulário sem clique (Enter na busca);
 * - caminho = páginas carregadas, na ordem;
 * - profundidade = níveis do início até a página atual; voltar a uma página já vista corta o
 *   caminho até ela, então idas e voltas não aumentam a profundidade.
 * Rolar, passar o mouse e clicar em área vazia não contam.
 */

export type RecordingEnd = 'stopped' | 'closed' | 'limit';

export interface RecordingState {
  running: boolean;
  seconds: number;
  interactions: number;
  depth: number;
  path: { url: string; title: string }[];
  endedReason: RecordingEnd | null;
}

export interface TaskRecorderSession {
  state(): RecordingState;
  stop(reason?: RecordingEnd): Promise<RecordingState>;
}

export interface RecorderLimits {
  maxSeconds: number;
  maxInteractions: number;
}

const BINDING = '__auditoriaRfInteraction';

/** Roda em cada página do portal; só observa, não muda nada na página. */
export const INTERACTION_SCRIPT = `(() => {
  if (window.top !== window) return;
  const CLICKABLE = 'a[href],button,summary,label,input[type=checkbox],input[type=radio],input[type=submit],input[type=button],input[type=image],input[type=reset],[role=button],[role=link],[role=menuitem],[role=tab],[role=option],[role=checkbox],[role=radio],[role=switch],[onclick]';
  let last = 0;
  const count = (kind) => {
    const now = Date.now();
    // Um gesto só: o clique no rótulo repassa outro clique ao campo, o botão de envio dispara o submit.
    if (now - last < 600) return;
    last = now;
    try { window.${BINDING}(kind); } catch {}
  };
  document.addEventListener('click', (e) => {
    if (!e.isTrusted || !(e.target instanceof Element)) return;
    if (e.target.closest('select')) return;
    if (e.target.closest(CLICKABLE)) count('click');
  }, true);
  document.addEventListener('change', (e) => {
    if (e.isTrusted && e.target instanceof HTMLSelectElement) count('select');
  }, true);
  document.addEventListener('submit', () => count('submit'), true);
})();`;

const normalize = (url: string) => {
  try {
    const u = new URL(url);
    u.hash = '';
    return u.href.replace(/\/$/, '');
  } catch {
    return url;
  }
};

export async function startTaskRecording(
  launch: () => Promise<Browser>,
  startUrl: string,
  limits: RecorderLimits,
  now: () => number = Date.now,
): Promise<TaskRecorderSession> {
  const browser = await launch();
  let context: BrowserContext;
  try {
    context = await browser.newContext({ viewport: null });
  } catch (error) {
    await browser.close().catch(() => {});
    throw error;
  }

  let startedAt: number | null = null;
  let endedAt: number | null = null;
  let endedReason: RecordingEnd | null = null;
  let interactions = 0;
  const path: { url: string; title: string }[] = [];
  const stack: string[] = [];
  let closing: Promise<void> | null = null;

  const elapsed = () =>
    startedAt === null
      ? 0
      : Math.min(limits.maxSeconds, Math.floor(((endedAt ?? now()) - startedAt) / 1000));

  const state = (): RecordingState => {
    if (endedReason === null && elapsed() >= limits.maxSeconds) void finish('limit');
    return {
      running: endedReason === null,
      seconds: elapsed(),
      interactions,
      depth: Math.max(0, stack.length - 1),
      path: path.map((p) => ({ ...p })),
      endedReason,
    };
  };

  const finish = (reason: RecordingEnd) => {
    if (endedReason === null) {
      endedReason = reason;
      endedAt = now();
    }
    closing ??= browser.close().catch(() => {});
    return closing;
  };

  const visit = (url: string) => {
    if (endedReason !== null || !/^https?:/.test(url)) return;
    const key = normalize(url);
    if (stack.at(-1) === key) return;
    const seen = stack.indexOf(key);
    if (seen >= 0) stack.length = seen + 1;
    else stack.push(key);
    if (path.length < 50) path.push({ url, title: '' });
  };

  const watch = (page: Page) => {
    page.on('framenavigated', (frame) => {
      if (frame === page.mainFrame()) visit(frame.url());
    });
    page.on('load', () => {
      const entry = path.findLast((p) => normalize(p.url) === normalize(page.url()));
      if (entry && !entry.title)
        void page
          .title()
          .then((t) => (entry.title = t.trim().slice(0, 200)))
          .catch(() => {});
    });
    page.on('close', () => {
      if (context.pages().length === 0) void finish('closed');
    });
  };

  await context.exposeBinding(BINDING, () => {
    if (endedReason !== null || startedAt === null) return;
    interactions += 1;
    if (interactions >= limits.maxInteractions) void finish('limit');
  });
  await context.addInitScript(INTERACTION_SCRIPT);
  context.on('page', watch);
  browser.on('disconnected', () => {
    if (endedReason === null) {
      endedReason = 'closed';
      endedAt = now();
    }
  });

  const page = await context.newPage();
  try {
    await page.goto(startUrl, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  } catch {
    // Portal lento ou fora do ar: a janela fica aberta e o auditor decide.
  }
  // O tempo começa com a página inicial na tela.
  startedAt = now();

  return {
    state,
    async stop(reason: RecordingEnd = 'stopped') {
      await finish(reason);
      return state();
    },
  };
}
