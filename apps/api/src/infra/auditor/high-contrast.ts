import { AxeBuilder } from '@axe-core/playwright';
import type { AxeResults } from 'axe-core';
import type { Page } from 'playwright';
import { selectorOf } from './axe-mapping.js';

// Modo de alto contraste do próprio portal (ADR 0022). Muitos portais do governo têm um botão
// "Alto contraste" na barra de acessibilidade. Pela técnica G174 do W3C, a versão alternativa só
// vale se o botão tiver contraste suficiente e a versão alternativa passar. Aqui o motor acha o
// botão sozinho, clica, roda de novo só a regra de contraste e guarda o resultado à parte: a
// métrica principal continua sendo a da página como ela abre.

export interface HighContrastCheck {
  /** Achou um controle de alto contraste visível na página. */
  found: boolean;
  /** Texto (ou nome acessível) do controle encontrado. */
  control: string | null;
  /** O próprio controle reprovou em contraste na avaliação principal (`null`: não avaliado). */
  controlFailsContrast: boolean | null;
  /** O clique mudou a aparência da página (classe ou cores do `html`/`body`). */
  changed: boolean;
  /** Elementos reprovados em contraste antes do clique (avaliação principal). */
  before: number;
  /** Depois do clique: reprovados, aprovados e a conferir, só na regra de contraste. */
  violations: number;
  passes: number;
  incomplete: number;
  /** Até 20 elementos que continuam reprovados no modo de alto contraste. */
  failing: { selector: string; html: string }[];
  /** Por que a verificação não terminou (a página em si segue avaliada). */
  error: string | null;
}

const CONTROL_ATTRIBUTE = 'data-auditoria-rf-alto-contraste';
const CONTROL_PATTERN = 'alto[\\s-]*contraste|high[\\s-]*contrast';
const CHECK_TIMEOUT_MS = 25_000;
const MAX_FAILING = 20;

function nodeCount(results: AxeResults, kind: 'violations' | 'passes' | 'incomplete'): number {
  return results[kind]
    .filter((r) => r.id === 'color-contrast')
    .reduce((sum, r) => sum + r.nodes.length, 0);
}

function notFound(before: number): HighContrastCheck {
  return {
    found: false,
    control: null,
    controlFailsContrast: null,
    changed: false,
    before,
    violations: 0,
    passes: 0,
    incomplete: 0,
    failing: [],
    error: null,
  };
}

// Código que roda no navegador, como texto: os tipos do projeto são os do Node, sem o DOM.
const browser = (fn: string, args: unknown) => `(${fn})(${JSON.stringify(args)})`;

const MARK_CONTROL = String.raw`({ pattern, attribute }) => {
  const re = new RegExp(pattern, 'i');
  const candidates = document.querySelectorAll(
    'a, button, [role="button"], input[type="button"], input[type="submit"]',
  );
  for (const el of candidates) {
    const img = el.querySelector('img');
    const name = [
      el.innerText,
      el.getAttribute('aria-label'),
      el.getAttribute('title'),
      el.tagName === 'INPUT' ? el.value : null,
      img ? img.getAttribute('alt') : null,
    ]
      .filter(Boolean)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!re.test(name)) continue;
    const box = el.getBoundingClientRect();
    if (box.width === 0 || box.height === 0 || getComputedStyle(el).visibility === 'hidden') continue;
    el.setAttribute(attribute, '');
    return name.slice(0, 80);
  }
  return null;
}`;

const CONTROL_FAILS = String.raw`({ attribute, selectors }) => {
  const control = document.querySelector('[' + attribute + ']');
  if (!control) return null;
  return selectors.some((s) => {
    try {
      const el = document.querySelector(s);
      return !!el && (el === control || control.contains(el));
    } catch {
      return false;
    }
  });
}`;

const APPEARANCE = String.raw`() => {
  const h = document.documentElement;
  const b = document.body;
  const hs = getComputedStyle(h);
  const bs = b ? getComputedStyle(b) : null;
  return [
    h.className,
    b && b.className,
    hs.backgroundColor,
    hs.color,
    hs.filter,
    bs && bs.backgroundColor,
    bs && bs.color,
    bs && bs.filter,
  ].join('|');
}`;

/** Procura o controle, marca-o com um atributo e devolve o nome; `null` se não houver. */
async function markControl(page: Page): Promise<string | null> {
  return page.evaluate<string | null>(
    browser(MARK_CONTROL, { pattern: CONTROL_PATTERN, attribute: CONTROL_ATTRIBUTE }),
  );
}

/** O controle (ou algo dentro dele) está entre os reprovados em contraste da avaliação principal? */
async function controlFails(page: Page, results: AxeResults): Promise<boolean | null> {
  const selectors = results.violations
    .filter((r) => r.id === 'color-contrast')
    .flatMap((r) => r.nodes.map((n) => selectorOf(n.target)))
    .filter((s) => !s.includes(' >>> ') && !s.includes(' | '));
  return page.evaluate<boolean | null>(
    browser(CONTROL_FAILS, { attribute: CONTROL_ATTRIBUTE, selectors }),
  );
}

async function appearance(page: Page): Promise<string> {
  return page.evaluate<string>(browser(APPEARANCE, null));
}

async function run(page: Page, main: AxeResults): Promise<HighContrastCheck> {
  const before = nodeCount(main, 'violations');
  const control = await markControl(page);
  if (!control) return notFound(before);
  const result: HighContrastCheck = { ...notFound(before), found: true, control };
  try {
    result.controlFailsContrast = await controlFails(page, main);
    const startUrl = page.url();
    const look = await appearance(page);
    await page.locator(`[${CONTROL_ATTRIBUTE}]`).first().click({ timeout: 5_000 });
    await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
    await page.waitForTimeout(800);
    if (new URL(page.url()).host !== new URL(startUrl).host) {
      result.error = 'O botão de alto contraste levou para outro domínio.';
      return result;
    }
    result.changed = page.url() !== startUrl || (await appearance(page)) !== look;
    const after = await new AxeBuilder({ page }).withRules(['color-contrast']).analyze();
    result.violations = nodeCount(after, 'violations');
    result.passes = nodeCount(after, 'passes');
    result.incomplete = nodeCount(after, 'incomplete');
    result.failing = after.violations
      .filter((r) => r.id === 'color-contrast')
      .flatMap((r) => r.nodes)
      .slice(0, MAX_FAILING)
      .map((n) => ({ selector: selectorOf(n.target), html: n.html.slice(0, 300) }));
  } catch (err) {
    result.error = `Não foi possível testar o alto contraste: ${err instanceof Error ? err.message.split('\n')[0] : String(err)}`;
  }
  return result;
}

/**
 * Testa o modo de alto contraste do portal. Nunca lança erro nem derruba a página: no pior caso
 * devolve `error`. Deve rodar por último, porque o clique muda a página.
 */
export async function checkHighContrast(page: Page, main: AxeResults): Promise<HighContrastCheck> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<HighContrastCheck>((resolve) => {
    timer = setTimeout(
      () =>
        resolve({
          ...notFound(nodeCount(main, 'violations')),
          error: 'O teste de alto contraste passou do tempo.',
        }),
      CHECK_TIMEOUT_MS,
    );
  });
  try {
    return await Promise.race([
      run(page, main).catch((err: unknown) => ({
        ...notFound(nodeCount(main, 'violations')),
        error: `Não foi possível testar o alto contraste: ${String(err)}`,
      })),
      timeout,
    ]);
  } finally {
    clearTimeout(timer);
  }
}
