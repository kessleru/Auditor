import { AxeBuilder } from '@axe-core/playwright';
import type { AxeResults } from 'axe-core';
import type { Page } from 'playwright';
import { selectorOf } from './axe-mapping.js';
import { freezeAnimations } from './page-checks.js';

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
  /**
   * Como o controle foi achado: pelo nome e visível (`name`); pelo nome, mas escondido num menu
   * fechado, acionado por script (`hidden`); ou só pela classe/id, sem nome (`attribute`).
   */
  detection?: 'name' | 'hidden' | 'attribute';
  /** O modo usa filtro CSS (ex.: `invert`): o axe não calcula contraste com filtro. */
  usesFilter?: boolean;
  /**
   * HTML da página já no modo alto contraste, para o visualizador mostrar as duas versões. Vai
   * para um arquivo próprio, nunca para o JSON gravado no banco.
   */
  html?: string;
}

const CONTROL_ATTRIBUTE = 'data-auditoria-rf-alto-contraste';
// Nome com "alto contraste" em qualquer lugar, ou o nome inteiro "contraste" (com poucas variações).
const CONTROL_PATTERN =
  'alto[\\s-]*contraste|high[\\s-]*contrast|^(?:modo\\s+|alternar\\s+|ativar\\s+)?contraste(?:\\s+alto)?$|^contrast$';
const ATTRIBUTE_PATTERN = 'contrast';
const CHECK_TIMEOUT_MS = 25_000;
const MAX_FAILING = 50;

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

const MARK_CONTROL = String.raw`({ pattern, attrPattern, attribute }) => {
  const re = new RegExp(pattern, 'i');
  const attrRe = new RegExp(attrPattern, 'i');
  const candidates = [...document.querySelectorAll(
    'a, button, [role="button"], [role="switch"], [role="menuitem"], [role="menuitemcheckbox"], ' +
    'input[type="button"], input[type="submit"], input[type="checkbox"]',
  )];
  const nameOf = (el) => {
    const img = el.querySelector('img');
    const labels = el.labels ? [...el.labels].map((l) => l.innerText || l.textContent) : [];
    return [
      el.innerText || el.textContent,
      el.getAttribute('aria-label'),
      el.getAttribute('title'),
      el.tagName === 'INPUT' && el.type !== 'checkbox' ? el.value : null,
      img ? img.getAttribute('alt') : null,
      ...labels,
    ]
      .filter(Boolean)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
  };
  const visible = (el) => {
    const target = el.tagName === 'INPUT' && el.type === 'checkbox' && el.labels && el.labels[0] ? el.labels[0] : el;
    const box = target.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && getComputedStyle(target).visibility !== 'hidden';
  };
  const named = candidates.map((el) => ({ el, name: nameOf(el) })).filter((c) => re.test(c.name));
  const pick = (c, detection) => {
    c.el.setAttribute(attribute, detection);
    return { name: (c.name || c.el.getAttribute('class') || c.el.id || '').slice(0, 80), detection };
  };
  const shown = named.find((c) => visible(c.el));
  if (shown) return pick(shown, 'name');
  if (named[0]) return pick(named[0], 'hidden');
  const byAttr = candidates.find(
    (el) => visible(el) && attrRe.test((el.id || '') + ' ' + (el.getAttribute('class') || '')),
  );
  return byAttr ? pick({ el: byAttr, name: '' }, 'attribute') : null;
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

// Retrato da aparência: classes e filtro do html/body e as cores calculadas de até 300 elementos
// com texto. Compara antes e depois do clique, inclusive quando o modo recarrega a página.
const APPEARANCE = String.raw`() => {
  const h = document.documentElement;
  const b = document.body;
  const parts = [h.className, b && b.className, getComputedStyle(h).filter, b && getComputedStyle(b).filter];
  let n = 0;
  for (const el of (b ? b.querySelectorAll('*') : [])) {
    if (n >= 300) break;
    if (!el.firstChild || el.firstChild.nodeType !== 3 || !el.firstChild.textContent.trim()) continue;
    const st = getComputedStyle(el);
    parts.push(st.color + '/' + st.backgroundColor);
    n++;
  }
  return parts.join('|');
}`;

const USES_FILTER = String.raw`() => {
  const f = (el) => (el ? getComputedStyle(el).filter : 'none');
  return [f(document.documentElement), f(document.body)].some((v) => v && v !== 'none');
}`;

type Detection = NonNullable<HighContrastCheck['detection']>;

/** Procura o controle e marca-o com um atributo; `null` se não houver. */
async function markControl(page: Page): Promise<{ name: string; detection: Detection } | null> {
  return page.evaluate<{ name: string; detection: Detection } | null>(
    browser(MARK_CONTROL, {
      pattern: CONTROL_PATTERN,
      attrPattern: ATTRIBUTE_PATTERN,
      attribute: CONTROL_ATTRIBUTE,
    }),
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
  const result: HighContrastCheck = {
    ...notFound(before),
    found: true,
    control: control.name || null,
    detection: control.detection,
  };
  try {
    result.controlFailsContrast = await controlFails(page, main);
    const startUrl = page.url();
    const look = await appearance(page);
    const filterBefore = await page.evaluate<boolean>(browser(USES_FILTER, null));
    // Escondido num menu fechado, ou coberto (interruptor estilizado sobre o checkbox): aciona por
    // script, como o próprio menu faria.
    const scriptClick = () =>
      page.evaluate(
        browser(
          String.raw`({ attribute }) => document.querySelector('[' + attribute + ']').click()`,
          { attribute: CONTROL_ATTRIBUTE },
        ),
      );
    if (control.detection === 'hidden') await scriptClick();
    else {
      await page
        .locator(`[${CONTROL_ATTRIBUTE}]`)
        .first()
        .click({ timeout: 5_000 })
        .catch(scriptClick);
    }
    await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
    await page.waitForTimeout(800);
    if (new URL(page.url()).host !== new URL(startUrl).host) {
      result.error = 'O botão de alto contraste levou para outro domínio.';
      return result;
    }
    result.changed = page.url() !== startUrl || (await appearance(page)) !== look;
    result.usesFilter = !filterBefore && (await page.evaluate<boolean>(browser(USES_FILTER, null)));
    await freezeAnimations(page);
    const after = await new AxeBuilder({ page }).withRules(['color-contrast']).analyze();
    result.violations = nodeCount(after, 'violations');
    result.passes = nodeCount(after, 'passes');
    result.incomplete = nodeCount(after, 'incomplete');
    result.failing = after.violations
      .filter((r) => r.id === 'color-contrast')
      .flatMap((r) => r.nodes)
      .slice(0, MAX_FAILING)
      .map((n) => ({ selector: selectorOf(n.target), html: n.html.slice(0, 300) }));
    result.html = await page.content().catch(() => undefined);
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
