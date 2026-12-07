import { createRequire } from 'node:module';
import { AxeBuilder } from '@axe-core/playwright';
import type { AxeResults, Result } from 'axe-core';
import { type Browser, type BrowserContext, chromium, errors, type Page } from 'playwright';
import { MIN_REQUEST_INTERVAL_MS } from '../crawler/http.js';
import { type HostThrottle, sharedHostThrottle } from '../crawler/throttle.js';
import { isWithinDomain } from '../crawler/url.js';
import { type ElementFacts, FACT_RULES, selectorOf } from './axe-mapping.js';
import { checkHighContrast, type HighContrastCheck } from './high-contrast.js';
import { freezeAnimations, settleAndCheck } from './page-checks.js';
import { readAsScreenReader, type ScreenReaderReading } from './screen-reader.js';

// Auditoria automatizada de uma página (seção 3.2 do plano).

export const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
export const VIEWPORT = { width: 1280, height: 800 };
export const NAVIGATION_TIMEOUT_MS = 30_000;

// A versão registrada é a do axe-core que o @axe-core/playwright injeta na página (a resolvida a
// partir dele), não a de qualquer axe-core que esteja no projeto. Ver também a conferência com
// `results.testEngine.version` em cada página.
const requireHere = createRequire(import.meta.url);
export const AXE_VERSION: string = createRequire(requireHere.resolve('@axe-core/playwright'))(
  'axe-core/package.json',
).version;

export interface AuditorVersions {
  axeVersion: string;
  browserVersion: string;
  userAgent: string;
}

/** Foto de um elemento reprovado, casada com o achado pela regra e pelo seletor (ADR 0014). */
export interface ElementScreenshot {
  ruleId: string;
  selector: string;
  image: Buffer;
}

export type AuditOutcome =
  | {
      ok: true;
      httpStatus: number | null;
      finalUrl: string;
      html: string;
      results: AxeResults;
      screenshots: ElementScreenshot[];
      /** `networkidle` ou `load` (recuo: a rede nunca ficou ociosa; ADR 0023). */
      loadState?: 'networkidle' | 'load';
      /** Tempo até o fim do evento `load`, em ms; `null` se o navegador não informou. */
      loadTimeMs: number | null;
      /** O que o navegador leu dos elementos reprovados, por seletor (completa a evidência). */
      elementFacts: Record<string, ElementFacts>;
      /** Teste do modo de alto contraste do portal (ADR 0022); não entra na métrica principal. */
      highContrast?: HighContrastCheck;
      /** Leitura simulada de leitor de tela (ADR 0024); `null` se não foi possível. */
      screenReader?: ScreenReaderReading | null;
    }
  | { ok: false; httpStatus: number | null; error: string };

export const MAX_SCREENSHOTS_PER_PAGE = 30;
/**
 * Teto da análise de uma página depois da navegação (axe, fotos, alto contraste). Página que
 * trava o navegador (laço infinito de script) é interrompida aqui; antes, travava a coleta.
 */
export const PAGE_ANALYSIS_BUDGET_MS = 120_000;
const SCREENSHOT_MARGIN_PX = 16;
const MAX_SCREENSHOT_HEIGHT_PX = 600;
const HIGHLIGHT_ATTRIBUTE = 'data-auditoria-rf-alvo';

/**
 * Fotografa os elementos reprovados, com uma margem para mostrar o fundo e a vizinhança e um
 * contorno de destaque. Roda depois do axe e do snapshot: não muda o que foi avaliado nem o HTML
 * salvo. Elemento em iframe ou shadow DOM, invisível, ou a página inteira (`html`, `body`) fica
 * sem foto; uma foto que falha nunca falha a página.
 */
async function captureElements(page: Page, violations: Result[]): Promise<ElementScreenshot[]> {
  const shots: ElementScreenshot[] = [];
  const seen = new Set<string>();
  const viewport = page.viewportSize() ?? VIEWPORT;
  await page
    .addStyleTag({
      content: `[${HIGHLIGHT_ATTRIBUTE}]{outline:3px solid #d4351c !important;outline-offset:2px !important}`,
    })
    .catch(() => {});

  for (const rule of violations) {
    for (const node of rule.nodes) {
      if (shots.length >= MAX_SCREENSHOTS_PER_PAGE) return shots;
      const [target] = node.target;
      if (node.target.length !== 1 || typeof target !== 'string') continue;
      const selector = selectorOf(node.target);
      const key = `${rule.id} ${selector}`;
      if (seen.has(key)) continue;
      seen.add(key);
      try {
        const element = await page.$(`css=${target}`);
        if (!element) continue;
        const tag = await element.evaluate((el) => el.tagName.toLowerCase());
        if (tag === 'html' || tag === 'body') continue;
        // No centro da janela, e não só "visível": um cabeçalho fixo ou um aviso de cookies no
        // rodapé cobriria o elemento que já está na janela, mas na borda.
        await element.evaluate((el) =>
          el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }),
        );
        const box = await element.boundingBox();
        if (!box || box.width < 1 || box.height < 1) continue;
        const x = Math.max(0, box.x - SCREENSHOT_MARGIN_PX);
        const y = Math.max(0, box.y - SCREENSHOT_MARGIN_PX);
        const clip = {
          x,
          y,
          width: Math.min(viewport.width - x, box.x + box.width + SCREENSHOT_MARGIN_PX - x),
          height: Math.min(
            viewport.height - y,
            MAX_SCREENSHOT_HEIGHT_PX,
            box.y + box.height + SCREENSHOT_MARGIN_PX - y,
          ),
        };
        if (clip.width < 1 || clip.height < 1) continue;
        await element.evaluate((el, name) => el.setAttribute(name, ''), HIGHLIGHT_ATTRIBUTE);
        let image: Buffer;
        try {
          image = await page.screenshot({
            clip,
            type: 'jpeg',
            quality: 75,
            animations: 'disabled',
            timeout: 5000,
          });
        } finally {
          // Sempre sai, mesmo se a foto falhar: senão o contorno aparece na foto do próximo achado.
          await element
            .evaluate((el, name) => el.removeAttribute(name), HIGHLIGHT_ATTRIBUTE)
            .catch(() => {});
        }
        shots.push({ ruleId: rule.id, selector, image });
      } catch {
        // A foto é complemento: sem ela, o achado mostra só o código.
      }
    }
  }
  return shots;
}

/**
 * Tempo até o fim do evento `load`, medido pelo próprio navegador (Navigation Timing). É dado de
 * usabilidade e ajuda a explicar os tempos esgotados; só lê, não muda a página.
 */
async function measureLoadTime(page: Page): Promise<number | null> {
  try {
    const ms = await page.evaluate(() => {
      // Roda no navegador; os tipos do projeto são os do Node, sem o PerformanceNavigationTiming.
      const timing = performance as unknown as {
        getEntriesByType(type: string): { loadEventEnd: number }[];
      };
      const [nav] = timing.getEntriesByType('navigation');
      return nav && nav.loadEventEnd > 0 ? nav.loadEventEnd : null;
    });
    return ms === null ? null : Math.round(ms);
  } catch {
    return null;
  }
}

const MAX_FACT_ELEMENTS = 500;
const MAX_FACT_LENGTH = 500;

/**
 * Lê dos elementos reprovados o que o axe não informa (fonte calculada, endereço da imagem,
 * destino do link, tipo do campo), numa única chamada ao navegador. Só lê, depois do axe e do
 * snapshot; alvo em iframe ou shadow DOM fica de fora, e uma falha aqui só deixa o achado sem essa
 * parte da evidência.
 */
async function readElementFacts(
  page: Page,
  violations: Result[],
): Promise<Record<string, ElementFacts>> {
  const wanted = new Map<string, string>();
  for (const rule of violations) {
    if (!FACT_RULES.has(rule.id)) continue;
    for (const node of rule.nodes) {
      const [target] = node.target;
      if (node.target.length !== 1 || typeof target !== 'string') continue;
      if (wanted.size >= MAX_FACT_ELEMENTS) break;
      wanted.set(selectorOf(node.target), target);
    }
  }
  if (wanted.size === 0) return {};
  const entries = [...wanted];
  try {
    const facts = await page.evaluate(
      ({ targets, max }) => {
        // Roda no navegador; os tipos do projeto são os do Node, sem o DOM.
        type BrowserElement = {
          tagName: string;
          getAttribute(name: string): string | null;
          currentSrc?: string;
          src?: string;
          href?: unknown;
          type?: string;
        };
        const dom = globalThis as unknown as {
          document: { querySelector(selector: string): BrowserElement | null };
          getComputedStyle(el: BrowserElement): { fontFamily: string };
        };
        const clip = (value: string | null | undefined) => (value ? value.slice(0, max) : null);
        return targets.map((target) => {
          try {
            const el = dom.document.querySelector(target);
            if (!el) return null;
            const tag = el.tagName.toLowerCase();
            return {
              fontFamily: clip(dom.getComputedStyle(el).fontFamily),
              src: clip(el.currentSrc || el.src || el.getAttribute('src')),
              href: clip(typeof el.href === 'string' ? el.href : el.getAttribute('href')),
              fieldType:
                tag === 'input'
                  ? (el.type ?? 'text')
                  : tag === 'select' || tag === 'textarea'
                    ? tag
                    : null,
            };
          } catch {
            return null;
          }
        });
      },
      { targets: entries.map(([, target]) => target), max: MAX_FACT_LENGTH },
    );
    return Object.fromEntries(
      entries.flatMap(([selector], i) => (facts[i] ? [[selector, facts[i]]] : [])),
    );
  } catch {
    return {};
  }
}

export interface AuditOptions {
  /**
   * Domínio da instituição. A página que termina fora dele (ex.: desafio de proteção contra robôs
   * noutro domínio) vira falha: auditar o desafio mediria outro site (ADR 0016).
   */
  domain?: string;
}

export interface PageAuditor {
  versions(): Promise<AuditorVersions>;
  audit(url: string, options?: AuditOptions): Promise<AuditOutcome>;
  close(): Promise<void>;
}

/** Motivo da falha se a página aberta saiu do domínio da instituição; `null` se não saiu. */
export function offDomainReason(pageUrl: string, domain: string | undefined): string | null {
  if (!domain) return null;
  let host: string;
  try {
    host = new URL(pageUrl).hostname;
  } catch {
    return null;
  }
  if (!host || isWithinDomain(host, domain)) return null;
  return `A página redirecionou para ${host}, fora do domínio da instituição (${domain}): provável proteção contra robôs. A ferramenta não contorna bloqueios; o portal fica sem dado.`;
}

export interface PlaywrightAuditorOptions {
  userAgent: string;
  /** Teto da análise depois da navegação (padrão `PAGE_ANALYSIS_BUDGET_MS`). */
  analysisBudgetMs?: number;
  throttle?: HostThrottle;
  minIntervalMs?: number;
  navigationTimeoutMs?: number;
  launch?: () => Promise<Browser>;
  /** Proxy da rede institucional, o mesmo do crawler (CRAWLER_PROXY). */
  proxy?: string;
}

/**
 * Merece uma tentativa extra: falha de rede, inclusive o tempo esgotado (seção 3.2.1), e falhas
 * do próprio navegador que não dizem nada sobre a página (processo caiu, a página redirecionou por
 * script no meio da análise e o contexto de execução se perdeu).
 */
export function isTransientFailure(err: unknown): boolean {
  if (err instanceof errors.TimeoutError) return true;
  return (
    err instanceof Error &&
    /net::ERR_|NS_ERROR_|ECONNREFUSED|ECONNRESET|ENOTFOUND|Execution context was destroyed|Target (?:page, context or browser )?(?:has been )?closed|Browser has been closed|Page crashed|crashed/i.test(
      err.message,
    )
  );
}

const firstLine = (err: unknown) =>
  (err instanceof Error ? err.message : String(err)).split('\n')[0] ?? '';

const NETWORK_ERRORS: [RegExp, string][] = [
  [/ERR_NAME_NOT_RESOLVED|ENOTFOUND/, 'Endereço não encontrado (falha de DNS)'],
  [/ERR_CONNECTION_REFUSED|ECONNREFUSED/, 'Conexão recusada pelo servidor'],
  [/ERR_CONNECTION_RESET|ECONNRESET/, 'Conexão interrompida pelo servidor'],
  [/ERR_CONNECTION_TIMED_OUT|ERR_TIMED_OUT/, 'O servidor não respondeu a tempo'],
  [/ERR_CERT_|ERR_SSL_/, 'Certificado de segurança (TLS) inválido'],
  [/ERR_TOO_MANY_REDIRECTS/, 'Redirecionamentos demais'],
  [/ERR_INTERNET_DISCONNECTED|ERR_NETWORK_CHANGED/, 'Sem conexão com a internet'],
];

/** Mensagem da falha em português, com o código técnico entre parênteses para diagnóstico. */
export function describeFailure(err: unknown, timeoutMs: number): string {
  if (err instanceof errors.TimeoutError) {
    return `Tempo esgotado: a página não terminou de carregar em ${Math.round(timeoutMs / 1000)} s (a coleta espera a rede ficar ociosa).`;
  }
  const line = firstLine(err);
  if (/Executable doesn't exist|browserType\.launch/i.test(line)) {
    return 'O navegador do Playwright não abriu. Instale com: npx playwright install chromium.';
  }
  if (/Download is starting/i.test(line)) {
    return 'A URL baixa um arquivo em vez de abrir uma página.';
  }
  const code = /net::ERR_[A-Z_]+|E[A-Z]{4,}/.exec(line)?.[0];
  const known = NETWORK_ERRORS.find(([pattern]) => pattern.test(line));
  if (known) return `${known[1]}${code ? ` (${code})` : ''}.`;
  return line;
}

/** Só HTML (ou XHTML) é auditado: PDF, imagem ou JSON aberto no navegador não é página do portal. */
const isHtml = (contentType: string | undefined) =>
  contentType === undefined || /html|xml/i.test(contentType);

export function createPlaywrightAuditor({
  userAgent,
  throttle = sharedHostThrottle,
  minIntervalMs = MIN_REQUEST_INTERVAL_MS,
  navigationTimeoutMs = NAVIGATION_TIMEOUT_MS,
  analysisBudgetMs = PAGE_ANALYSIS_BUDGET_MS,
  proxy,
  launch = () => chromium.launch(proxy ? { proxy: { server: proxy } } : {}),
}: PlaywrightAuditorOptions): PageAuditor {
  let browser: Promise<Browser> | null = null;
  // O navegador é reaproveitado entre páginas. Se ele cair (falta de memória, processo morto) ou
  // não conseguir abrir, a referência é descartada e a próxima página abre outro: antes, um
  // navegador morto ficava guardado e derrubava todas as páginas seguintes da coleta.
  const getBrowser = () => {
    if (!browser) {
      const launching = launch().then(
        (opened) => {
          opened.once('disconnected', () => {
            if (browser === launching) browser = null;
          });
          return opened;
        },
        (err: unknown) => {
          if (browser === launching) browser = null;
          throw err;
        },
      );
      browser = launching;
    }
    return browser;
  };

  return {
    async versions() {
      return {
        axeVersion: AXE_VERSION,
        browserVersion: `Chromium ${(await getBrowser()).version()}`,
        userAgent,
      };
    },

    async audit(url, { domain } = {}) {
      const host = new URL(url).host;
      let lastError: unknown;
      for (let attempt = 1; attempt <= 2; attempt++) {
        let context: BrowserContext | undefined;
        let page: Page | undefined;
        let stuck = false;
        const watchdog = setTimeout(() => {
          stuck = true;
          void context?.close().catch(() => {});
        }, navigationTimeoutMs + analysisBudgetMs);
        try {
          context = await (
            await getBrowser()
          ).newContext({ viewport: VIEWPORT, userAgent, locale: 'pt-BR' });
          page = await context.newPage();
          await throttle.wait(host, minIntervalMs);
          // Rede ociosa como no plano (seção 3); se um widget (VLibras, chat, analytics) nunca a
          // deixar ociosa, recua para o evento load dentro do mesmo prazo (ADR 0023).
          const started = Date.now();
          const response = await page.goto(url, {
            waitUntil: 'load',
            timeout: navigationTimeoutMs,
          });
          const loadState = await page
            .waitForLoadState('networkidle', {
              timeout: Math.max(1_000, navigationTimeoutMs - (Date.now() - started)),
            })
            .then(
              () => 'networkidle' as const,
              () => 'load' as const,
            );
          const httpStatus = response?.status() ?? null;
          const offDomain = offDomainReason(page.url(), domain);
          if (offDomain) return { ok: false, httpStatus, error: offDomain };
          if (httpStatus !== null && httpStatus >= 400) {
            return { ok: false, httpStatus, error: `A página respondeu HTTP ${httpStatus}.` };
          }
          const contentType = response?.headers()['content-type'];
          if (!isHtml(contentType)) {
            return {
              ok: false,
              httpStatus,
              error: `A URL não é uma página HTML (${contentType?.split(';')[0]}).`,
            };
          }
          const unusable = await settleAndCheck(page, url);
          // Redirecionamento por script durante a espera também conta.
          const offDomainLater = offDomainReason(page.url(), domain);
          if (offDomainLater) return { ok: false, httpStatus, error: offDomainLater };
          if (unusable) return { ok: false, httpStatus, error: unusable };
          // Animação no meio do ciclo (fade de carrossel) dava contraste diferente a cada coleta.
          await freezeAnimations(page);
          const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
          if (results.testEngine.version !== AXE_VERSION) {
            // Protege a reprodutibilidade: a versão gravada na coleta tem de ser a executada.
            return {
              ok: false,
              httpStatus,
              error: `O axe-core executado (${results.testEngine.version}) difere do registrado na coleta (${AXE_VERSION}).`,
            };
          }
          const html = await page.content();
          const loadTimeMs = await measureLoadTime(page);
          const elementFacts = await readElementFacts(page, results.violations);
          const screenReader = await readAsScreenReader(
            page,
            results.violations.flatMap((r) => r.nodes.map((n) => selectorOf(n.target))),
          );
          const screenshots = await captureElements(page, results.violations);
          // Por último: o clique muda a página, e tudo acima já foi lido como ela abriu.
          const highContrast = await checkHighContrast(page, results);
          return {
            ok: true,
            httpStatus,
            finalUrl: page.url(),
            html,
            results,
            screenshots,
            loadTimeMs,
            elementFacts,
            highContrast,
            screenReader,
            loadState,
          };
        } catch (err) {
          if (stuck) {
            return {
              ok: false,
              httpStatus: null,
              error: `A análise da página passou de ${Math.round((navigationTimeoutMs + analysisBudgetMs) / 1000)} s e foi interrompida (página muito grande ou travada por script).`,
            };
          }
          // Desafio que nunca termina de carregar (tempo esgotado já no outro domínio): o motivo
          // real é o redirecionamento, não a lentidão.
          const offDomain = page && !page.isClosed() ? offDomainReason(page.url(), domain) : null;
          if (offDomain) return { ok: false, httpStatus: null, error: offDomain };
          lastError = err;
          if (!isTransientFailure(err)) break;
        } finally {
          clearTimeout(watchdog);
          await context?.close().catch(() => {});
        }
      }
      return {
        ok: false,
        httpStatus: null,
        error: describeFailure(lastError, navigationTimeoutMs),
      };
    },

    async close() {
      if (browser) await (await browser).close();
      browser = null;
    },
  };
}
