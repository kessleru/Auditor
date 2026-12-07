// Script de marcações injetado na página salva (ADR 0018). Roda num sandbox sem origem e só fala
// com a janela do sistema por postMessage. Desenha caixas discretas num Shadow DOM (o CSS do
// portal não alcança, e o DOM avaliado não muda); os textos ficam todos no painel do sistema.
//
// Mensagens recebidas (do sistema):
//   { source: 'auditoria-rf', type: 'markers', items: [{ id, selector, severity, number }] }
//   { source: 'auditoria-rf', type: 'select', id }        → rola até o elemento e destaca
//   { source: 'auditoria-rf', type: 'show', all: boolean } → todas as caixas ou só a escolhida
// Enviadas (ao sistema), com source 'auditoria-rf-preview':
//   { type: 'ready' }
//   { type: 'resolved', results: [{ id, status: 'found' | 'hidden' | 'page' | 'missing' }] }
//   { type: 'select', id }                                 → clique numa caixa
//
// JS puro, como texto: vai para dentro de um <script> do documento salvo. Não é uma função TS
// convertida com toString(): o tsx do modo dev injeta auxiliares (`__name`) que o navegador não tem.

export const OVERLAY_SCRIPT = String.raw`(function overlay() {
  const SOURCE = 'auditoria-rf-preview';
  const send = (message) =>
    window.parent.postMessage({ source: SOURCE, ...message }, '*');
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Nada do portal leva para fora: links, botões e formulários ficam parados.
  document.addEventListener(
    'click',
    (event) => {
      const target = event.target;
      if (target && target.closest && target.closest('a, button, [role=button], input, label')) {
        event.preventDefault();
      }
    },
    true,
  );
  document.addEventListener('submit', (event) => event.preventDefault(), true);

  let markers = [];
  let selected = null;
  let showAll = true;
  let host = null;
  let layer = null;

  const STYLE = ':host { all: initial; } .layer { position: fixed; inset: 0; pointer-events: none; z-index: 2147483647; } .box { position: absolute; box-sizing: border-box; pointer-events: auto; cursor: pointer; border: 2px solid var(--c); border-radius: 3px; background: transparent; box-shadow: 0 0 0 1px rgba(255,255,255,.9); } .box.critical { --c: #b3261e; } .box.moderate { --c: #8a5300; border-style: dashed; } .box:hover { background: color-mix(in srgb, var(--c) 12%, transparent); } .box.dim { display: none; } .box.selected { border-width: 3px; border-style: solid; z-index: 1; box-shadow: 0 0 0 2px #fff, 0 0 0 9999px rgba(17,17,17,.45); } .box.selected.pulse { animation: pulse 700ms ease-out 2; } .tag { position: absolute; top: -22px; left: -3px; display: none; font: 600 12px/18px system-ui, sans-serif; color: #fff; background: var(--c); padding: 0 6px; border-radius: 3px 3px 3px 0; white-space: nowrap; } .box.selected .tag { display: block; } @keyframes pulse { 50% { outline: 6px solid color-mix(in srgb, var(--c) 45%, transparent); } }';

  function ensureLayer() {
    if (layer) return layer;
    host = document.createElement('auditoria-rf-marcacoes');
    // No <html>, fora do <body>: os seletores do axe apontam para o corpo e continuam valendo.
    document.documentElement.appendChild(host);
    const root = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = STYLE;
    layer = document.createElement('div');
    layer.className = 'layer';
    root.append(style, layer);
    return layer;
  }

  function resolve(selector) {
    // Alvo dentro de quadro (" | ") ou shadow DOM (" >>> "): o HTML salvo não tem esse conteúdo.
    if (selector.includes(' | ') || selector.includes(' >>> ')) return { status: 'missing' };
    let element = null;
    try {
      element = document.querySelector(selector);
    } catch {
      return { status: 'missing' };
    }
    if (!element) return { status: 'missing' };
    if (element === document.documentElement || element.closest('head')) {
      return { status: 'page' };
    }
    const rect = element.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return { status: 'hidden', element };
    return { status: 'found', element };
  }

  let frame = 0;
  function schedule() {
    if (!frame) frame = requestAnimationFrame(draw);
  }
  function draw() {
    frame = 0;
    for (const marker of markers) {
      const rect = marker.element.getBoundingClientRect();
      const style = marker.box.style;
      style.left = rect.left - 2 + 'px';
      style.top = rect.top - 2 + 'px';
      style.width = Math.max(rect.width, 4) + 4 + 'px';
      style.height = Math.max(rect.height, 4) + 4 + 'px';
      marker.box.classList.toggle('selected', marker.id === selected);
      marker.box.classList.toggle('dim', !showAll && marker.id !== selected);
    }
  }

  function setMarkers(items) {
    const target = ensureLayer();
    target.replaceChildren();
    markers = [];
    const results = items.map((item) => {
      const { status, element } = resolve(item.selector);
      if (status === 'found' && element) {
        const severity = item.severity === 'critical' ? 'critical' : 'moderate';
        const box = document.createElement('div');
        box.className = 'box ' + severity;
        const tag = document.createElement('span');
        tag.className = 'tag';
        tag.textContent = String(item.number);
        box.append(tag);
        box.addEventListener('click', (event) => {
          event.preventDefault();
          event.stopPropagation();
          send({ type: 'select', id: item.id });
        });
        target.append(box);
        markers.push({ id: item.id, number: item.number, severity, element, box });
      }
      return { id: item.id, status };
    });
    send({ type: 'resolved', results });
    schedule();
  }

  function select(id) {
    selected = id;
    const marker = markers.find((m) => m.id === id);
    if (marker) {
      marker.element.scrollIntoView({
        block: 'center',
        inline: 'nearest',
        behavior: reduceMotion ? 'auto' : 'smooth',
      });
      if (!reduceMotion) {
        marker.box.classList.remove('pulse');
        void marker.box.offsetWidth;
        marker.box.classList.add('pulse');
      }
    }
    schedule();
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window.parent) return;
    const data = event.data;
    if (!data || data.source !== 'auditoria-rf') return;
    if (data.type === 'markers' && Array.isArray(data.items)) {
      setMarkers(data.items);
    } else if (data.type === 'select') {
      select(typeof data.id === 'number' ? data.id : null);
    } else if (data.type === 'show') {
      showAll = data.all !== false;
      schedule();
    }
  });

  window.addEventListener('scroll', schedule, { passive: true, capture: true });
  window.addEventListener('resize', schedule);
  // Imagens e fontes chegando mudam o layout sem rolagem.
  document.addEventListener('load', schedule, true);
  if (document.fonts) void document.fonts.ready.then(schedule);
  if ('ResizeObserver' in window) {
    new ResizeObserver(schedule).observe(document.documentElement);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => send({ type: 'ready' }));
  } else {
    send({ type: 'ready' });
  }
})();`;
