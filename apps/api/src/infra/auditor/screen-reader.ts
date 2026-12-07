import type { Page } from 'playwright';

// Leitor de tela simulado (ADR 0024). Depois do axe, percorre a página na ordem do documento e
// guarda o que um leitor de tela recebe de cada parte: papel (link, botão, título...), nome
// acessível e estado. Usa as funções do próprio axe que ficam na página (mesmo cálculo de nome e
// mesmo seletor dos achados). É uma aproximação: não é a fala exata do NVDA nem do VoiceOver.

export interface ScreenReaderItem {
  kind: 'landmark' | 'heading' | 'control' | 'image' | 'list' | 'table' | 'frame' | 'text';
  role: string;
  name: string;
  level?: number;
  /** Estados anunciados: marcado, expandido, obrigatório, indisponível... */
  states?: string[];
  /** Itens da lista ou linhas da tabela. */
  count?: number;
  selector: string;
  /** Escondido do leitor de tela (só aparece em `bySelector`, para explicar um achado). */
  hidden?: boolean;
}

export interface ScreenReaderReading {
  items: ScreenReaderItem[];
  /** O que o leitor diz de cada elemento com achado, pelo seletor do axe. */
  bySelector: Record<string, ScreenReaderItem>;
  /** A página era grande demais: a leitura parou antes do fim. */
  truncated: boolean;
}

const MAX_ITEMS = 2_000;
const MAX_MS = 8_000;

const READ = String.raw`({ selectors, maxItems, maxMs }) => {
  if (typeof axe === 'undefined') return null;
  try { axe.teardown(); } catch (e) {}
  axe.setup(document);
  const started = Date.now();
  const LANDMARKS = ['banner', 'navigation', 'main', 'contentinfo', 'complementary', 'search', 'form', 'region'];
  const CONTROLS = ['link', 'button', 'checkbox', 'radio', 'textbox', 'searchbox', 'combobox', 'listbox',
    'switch', 'slider', 'spinbutton', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option'];
  const clip = (s) => (s || '').replace(/\s+/g, ' ').trim().slice(0, 300);
  const describe = (el) => {
    const v = axe.utils.getNodeFromTree(el);
    if (!v) return null;
    const role = axe.commons.aria.getRole(v) || '';
    let name = '';
    try { name = clip(axe.commons.text.accessibleTextVirtual(v)); } catch (e) {}
    const selector = axe.utils.getSelector(el);
    const tag = el.tagName.toLowerCase();
    if (LANDMARKS.includes(role)) {
      if ((role === 'region' || role === 'form') && !name) return { skip: true };
      return { kind: 'landmark', role, name, selector };
    }
    if (role === 'heading') {
      const level = Number(el.getAttribute('aria-level')) || Number(/^h([1-6])$/.exec(tag)?.[1]) || 2;
      return { kind: 'heading', role, name, level, selector, consume: true };
    }
    if (CONTROLS.includes(role)) {
      const states = [];
      const checked = el.getAttribute('aria-checked') ?? (('checked' in el && (el.type === 'checkbox' || el.type === 'radio')) ? String(el.checked) : null);
      if (checked === 'true') states.push('marcado');
      else if (checked === 'false') states.push('não marcado');
      const expanded = el.getAttribute('aria-expanded');
      if (expanded === 'true') states.push('expandido');
      else if (expanded === 'false') states.push('recolhido');
      if (el.getAttribute('aria-pressed') === 'true') states.push('pressionado');
      if (el.required || el.getAttribute('aria-required') === 'true') states.push('obrigatório');
      if (el.disabled || el.getAttribute('aria-disabled') === 'true') states.push('indisponível');
      if (el.getAttribute('aria-current') && el.getAttribute('aria-current') !== 'false') states.push('atual');
      return { kind: 'control', role, name, states, selector, consume: true };
    }
    if (role === 'img' || role === 'image' || role === 'graphics-document') {
      return { kind: 'image', role: 'img', name, selector, consume: true };
    }
    if (role === 'list') {
      const count = el.querySelectorAll(':scope > li, :scope > [role="listitem"]').length;
      return { kind: 'list', role, name, count, selector };
    }
    if (role === 'table' || role === 'grid') {
      return { kind: 'table', role: 'table', name, count: el.querySelectorAll('tr').length, selector };
    }
    if (tag === 'iframe') return { kind: 'frame', role: 'iframe', name: clip(el.getAttribute('title')), selector, consume: true };
    return null;
  };
  const visible = (el) => {
    const v = axe.utils.getNodeFromTree(el);
    try { return !!v && axe.commons.dom.isVisibleToScreenReaders(v); } catch (e) { return false; }
  };
  const BLOCKERS = 'a, button, input, select, textarea, h1, h2, h3, h4, h5, h6, img, svg, iframe, [role], [tabindex]';
  const items = [];
  let truncated = false;
  const stop = () => {
    if (items.length >= maxItems || Date.now() - started > maxMs) { truncated = true; return true; }
    return false;
  };
  const isInline = (el) => (getComputedStyle(el).display || '').startsWith('inline');
  // Filhos na ordem do documento: texto e elementos em linha sem partes interativas viram um só
  // trecho ("Texto do parágrafo com"), interrompido pelo link ou botão no meio, como o leitor lê.
  const walkChildren = (parent) => {
    let buffer = '';
    let at = parent;
    const flush = () => {
      const text = clip(buffer);
      if (text) items.push({ kind: 'text', role: 'text', name: text, selector: axe.utils.getSelector(at) });
      buffer = '';
    };
    for (const node of parent.childNodes) {
      if (stop()) return;
      if (node.nodeType === 3) { buffer += node.textContent; continue; }
      if (node.nodeType !== 1) continue;
      if (!visible(node)) continue;
      const d = describe(node);
      if (!d && !node.querySelector(BLOCKERS) && isInline(node)) {
        buffer += ' ' + (node.innerText || '') + ' ';
        continue;
      }
      flush();
      at = parent;
      walk(node);
    }
    flush();
  };
  const walk = (el) => {
    if (stop() || !visible(el)) return;
    // Rótulo que envolve o campo: o texto já é o nome do campo; o leitor fala uma vez só.
    if (el.tagName === 'LABEL' && el.control && el.contains(el.control) && visible(el.control)) {
      walk(el.control);
      return;
    }
    const d = describe(el);
    if (d && !d.skip) {
      const { consume, ...item } = d;
      items.push(item);
      if (consume) return;
    } else if (!d && !el.querySelector(BLOCKERS)) {
      // Bloco sem partes interativas é lido de uma vez.
      const text = clip(el.innerText);
      if (text) items.push({ kind: 'text', role: 'text', name: text, selector: axe.utils.getSelector(el) });
      return;
    }
    walkChildren(el);
  };
  if (document.body) walkChildren(document.body);
  const bySelector = {};
  for (const s of selectors) {
    try {
      const el = document.querySelector(s);
      if (!el) continue;
      const d = describe(el);
      const { consume, skip, ...item } = d && !d.skip ? d : { kind: 'text', role: '', name: clip(el.innerText), selector: s };
      bySelector[s] = { ...item, selector: s, hidden: !visible(el) };
    } catch (e) {}
  }
  try { axe.teardown(); } catch (e) {}
  return { items, bySelector, truncated };
}`;

/**
 * Lê a página como um leitor de tela (simulação). Roda logo depois do axe, com a página no mesmo
 * estado avaliado. Nunca derruba a página: sem resultado, devolve `null`.
 */
export async function readAsScreenReader(
  page: Page,
  violationSelectors: string[],
): Promise<ScreenReaderReading | null> {
  const selectors = violationSelectors.filter((s) => !s.includes(' >>> ') && !s.includes(' | '));
  try {
    return await page.evaluate<ScreenReaderReading | null>(
      `(${READ})(${JSON.stringify({ selectors, maxItems: MAX_ITEMS, maxMs: MAX_MS })})`,
    );
  } catch {
    return null;
  }
}
