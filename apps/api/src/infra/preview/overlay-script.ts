// Script de marcações injetado na página salva (ADR 0018). Roda num sandbox sem origem e só fala
// com a janela do sistema por postMessage. Desenha caixas discretas num Shadow DOM (o CSS do
// portal não alcança, e o DOM avaliado não muda); os textos ficam todos no painel do sistema.
//
// Mensagens recebidas (do sistema):
//   { source: 'auditoria-rf', type: 'markers', items: [{ id, selector, severity, number }] }
//   { source: 'auditoria-rf', type: 'select', id }        → rola até o elemento e destaca
//   { source: 'auditoria-rf', type: 'show', all: boolean } → todas as caixas ou só a escolhida
//   { source: 'auditoria-rf', type: 'passes', items: [{ selector }] } → caixas verdes do que
//     passou numa regra (lista vazia apaga); rola até o primeiro
// Enviadas (ao sistema), com source 'auditoria-rf-preview':
//   { type: 'ready' }
//   { type: 'resolved', results: [{ id, status: 'found' | 'tiny' | 'hidden' | 'page' | 'missing' }] }
//   ('tiny': achado, mas com poucos pixels na tela, como um link vazio; a caixa é desenhada maior)
//   { type: 'select', id }                                 → clique numa caixa
//   { source: 'auditoria-rf', type: 'focus', selector } → caixa azul no item do leitor de tela
//     simulado (selector null apaga); rola até ele
//   { type: 'passes-resolved', shown: number }             → quantas caixas verdes apareceram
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
  let failLayer = null;
  let passLayer = null;
  let passMarkers = [];
  let focusLayer = null;
  let focusMarker = null;

  const STYLE = ':host { all: initial; } .layer { position: fixed; inset: 0; pointer-events: none; z-index: 2147483647; } .box { position: absolute; box-sizing: border-box; pointer-events: auto; cursor: pointer; border: 2px solid var(--c); border-radius: 3px; background: transparent; box-shadow: 0 0 0 1px rgba(255,255,255,.9); } .box.critical { --c: #b3261e; } .box.moderate { --c: #8a5300; border-style: dashed; } .box:hover { background: color-mix(in srgb, var(--c) 12%, transparent); } .box.dim { display: none; } .focus { position: absolute; box-sizing: border-box; pointer-events: none; border: 3px solid #1d4ed8; border-radius: 3px; box-shadow: 0 0 0 2px #fff, 0 0 0 5px rgba(29,78,216,.35); } .pass { position: absolute; box-sizing: border-box; pointer-events: none; border: 2px dashed #1b7a55; border-radius: 3px; box-shadow: 0 0 0 1px rgba(255,255,255,.9); } .box.selected { border-width: 3px; border-style: solid; z-index: 1; box-shadow: 0 0 0 2px #fff, 0 0 0 9999px rgba(17,17,17,.45); } .box.selected.pulse { animation: pulse 700ms ease-out 2; } .tag { position: absolute; top: -22px; left: -3px; display: none; font: 600 12px/18px system-ui, sans-serif; color: #fff; background: var(--c); padding: 0 6px; border-radius: 3px 3px 3px 0; white-space: nowrap; } .box.selected .tag { display: block; } @keyframes pulse { 50% { outline: 6px solid color-mix(in srgb, var(--c) 45%, transparent); } }';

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
    passLayer = document.createElement('div');
    failLayer = document.createElement('div');
    focusLayer = document.createElement('div');
    layer.append(passLayer, failLayer, focusLayer);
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
    const rect = boxOf(element);
    if (rect.width === 0 && rect.height === 0) return { status: 'hidden', element };
    if (rect.width < 6 || rect.height < 6) return { status: 'tiny', element };
    return { status: 'found', element };
  }

  // Link "inline" com uma imagem em bloco dentro: o navegador dá ao link só a altura de uma linha,
  // e a caixa virava um traço embaixo da imagem. A caixa cobre também o que está dentro dele.
  function boxOf(element) {
    const rect = element.getBoundingClientRect();
    if (getComputedStyle(element).display !== 'inline') return rect;
    let left = rect.left, top = rect.top, right = rect.right, bottom = rect.bottom;
    const inner = element.querySelectorAll('*');
    for (let i = 0; i < inner.length && i < 50; i++) {
      const r = inner[i].getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      left = Math.min(left, r.left); top = Math.min(top, r.top);
      right = Math.max(right, r.right); bottom = Math.max(bottom, r.bottom);
    }
    return { left, top, width: right - left, height: bottom - top };
  }

  let frame = 0;
  function schedule() {
    if (!frame) frame = requestAnimationFrame(draw);
  }
  function place(style, rect) {
    // Elemento de poucos pixels (link vazio): a caixa fica com no mínimo 12 px, centrada nele.
    const width = Math.max(rect.width, 12) + 4;
    const height = Math.max(rect.height, 12) + 4;
    style.left = rect.left + rect.width / 2 - width / 2 + 'px';
    style.top = rect.top + rect.height / 2 - height / 2 + 'px';
    style.width = width + 'px';
    style.height = height + 'px';
  }
  function draw() {
    frame = 0;
    for (const pass of passMarkers) place(pass.box.style, boxOf(pass.element));
    if (focusMarker) place(focusMarker.box.style, boxOf(focusMarker.element));
    for (const marker of markers) {
      place(marker.box.style, boxOf(marker.element));
      marker.box.classList.toggle('selected', marker.id === selected);
      marker.box.classList.toggle('dim', !showAll && marker.id !== selected);
    }
  }

  function setMarkers(items) {
    ensureLayer();
    const target = failLayer;
    target.replaceChildren();
    markers = [];
    const results = items.map((item) => {
      const { status, element } = resolve(item.selector);
      if ((status === 'found' || status === 'tiny') && element) {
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

  function setPasses(items) {
    ensureLayer();
    passLayer.replaceChildren();
    passMarkers = [];
    for (const item of items) {
      const { status, element } = resolve(String(item.selector || ''));
      if ((status !== 'found' && status !== 'tiny') || !element) continue;
      const box = document.createElement('div');
      box.className = 'pass';
      passLayer.append(box);
      passMarkers.push({ element, box });
    }
    if (passMarkers[0]) {
      passMarkers[0].element.scrollIntoView({
        block: 'center',
        inline: 'nearest',
        behavior: reduceMotion ? 'auto' : 'smooth',
      });
    }
    send({ type: 'passes-resolved', shown: passMarkers.length });
    schedule();
  }

  function setFocus(selector) {
    ensureLayer();
    focusLayer.replaceChildren();
    focusMarker = null;
    if (!selector) return schedule();
    const { status, element } = resolve(String(selector));
    if ((status === 'found' || status === 'tiny' || status === 'hidden') && element) {
      const box = document.createElement('div');
      box.className = 'focus';
      focusLayer.append(box);
      focusMarker = { element, box };
      element.scrollIntoView({ block: 'center', inline: 'nearest', behavior: reduceMotion ? 'auto' : 'smooth' });
    }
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
    } else if (data.type === 'focus') {
      setFocus(typeof data.selector === 'string' ? data.selector : null);
    } else if (data.type === 'passes' && Array.isArray(data.items)) {
      setPasses(data.items);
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
