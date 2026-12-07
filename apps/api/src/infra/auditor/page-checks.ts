import type { Page } from 'playwright';

// Checagens antes do axe (ADR 0023). Sem elas, o motor auditava o que não é a página do portal
// (desafio antirrobô no próprio domínio, 404 disfarçado, tela de login, página em branco) e
// registrava "0 problemas", o que infla a conformidade. Também espera o conteúdo assentar.
//
// O código que roda no navegador vai como texto: os tipos do projeto são os do Node, sem o DOM.

const browser = (fn: string, args: unknown) => `(${fn})(${JSON.stringify(args)})`;

const SETTLE_QUIET_MS = 1_000;
const SETTLE_MAX_MS = 5_000;

const SETTLE = String.raw`({ quiet, max }) => new Promise((resolve) => {
  let last = Date.now();
  const start = last;
  const observer = new MutationObserver(() => { last = Date.now(); });
  observer.observe(document.documentElement, { childList: true, subtree: true });
  const tick = () => {
    const now = Date.now();
    if (now - last >= quiet || now - start >= max) {
      observer.disconnect();
      resolve(now - start);
    } else setTimeout(tick, 100);
  };
  setTimeout(tick, 100);
})`;

/**
 * Espera o DOM parar de mudar (1 s sem nós entrando ou saindo, no máximo 5 s). Pega tela de
 * "carregando" que some por script e conteúdo que chega por JavaScript depois da rede ociosa.
 * Carrossel que troca de slide sem parar só custa os 5 s.
 */
export async function settle(page: Page): Promise<void> {
  await page
    .evaluate(browser(SETTLE, { quiet: SETTLE_QUIET_MS, max: SETTLE_MAX_MS }))
    .catch(() => {});
}

const FREEZE = String.raw`() => {
  if (!document.getAnimations) return 0;
  let n = 0;
  for (const animation of document.getAnimations()) {
    try {
      const timing = animation.effect && animation.effect.getComputedTiming();
      if (timing && Number.isFinite(timing.endTime)) {
        animation.finish();
      } else if (animation.effect) {
        // Infinita: para no fim do primeiro ciclo (o último quadro-chave).
        const t = animation.effect.getTiming();
        const duration = Number(t.duration) || 0;
        animation.pause();
        animation.currentTime = (Number(t.delay) || 0) + Math.max(0, duration - 1);
      }
      n++;
    } catch (e) {}
  }
  return n;
}`;

/**
 * Leva animações e transições CSS (e da Web Animations API) ao estado final antes do axe
 * (ADR 0023). Sem isso, texto pego no meio de um "fade" dava falso positivo de contraste, e o
 * resultado mudava entre coletas. Animação feita por script (setInterval) não é alcançada.
 */
export async function freezeAnimations(page: Page): Promise<number> {
  return page.evaluate<number>(browser(FREEZE, null)).catch(() => 0);
}

interface PageFacts {
  title: string;
  h1: string;
  text: string;
  textLength: number;
  media: number;
  passwordFields: number;
  challengeMarkup: boolean;
}

const FACTS = String.raw`() => {
  const body = document.body;
  const text = body ? (body.innerText || '').replace(/\s+/g, ' ').trim() : '';
  const h1 = document.querySelector('h1');
  return {
    title: (document.title || '').trim(),
    h1: h1 ? (h1.innerText || h1.textContent || '').replace(/\s+/g, ' ').trim() : '',
    text: text.slice(0, 3000),
    textLength: text.length,
    media: document.querySelectorAll('img, svg, video, iframe, canvas, object, embed').length,
    passwordFields: [...document.querySelectorAll('input[type=password]')].filter((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    }).length,
    challengeMarkup: !!document.querySelector(
      '#challenge-form, #challenge-running, #cf-challenge-running, #cf-wrapper, .cf-browser-verification, ' +
      'iframe[src*="challenges.cloudflare.com"], iframe[src*="hcaptcha.com"], iframe[src*="recaptcha"], ' +
      '#px-captcha, #ddos-guard, [data-translate="checking_browser"]'
    ),
  };
}`;

/** Textos típicos de páginas de verificação de WAF/CDN (Cloudflare, Sucuri, Imperva, DDoS-Guard…). */
const CHALLENGE_TEXT =
  /just a moment|checking (?:your|if the site connection|the site connection)|verify(?:ing)? (?:you are|that you are) (?:a )?human|attention required|access denied|request unsuccessful|incapsula incident|sucuri website firewall|ddos-guard|please enable (?:javascript and )?cookies|verificando (?:se você é humano|seu navegador|a conexão)|acesso negado|confirme que você é humano/i;

/** Título ou `<h1>` inteiro de página de erro (não basta a frase aparecer no meio do texto). */
const NOT_FOUND_HEADING =
  /^(?:erro\s*)?404\b|^(?:página|pagina|conteúdo|conteudo|documento)\s+n[ãa]o\s+(?:foi\s+)?encontrad[ao]|^page not found|^not found$|^(?:oops|ops)[!.]?\s.*n[ãa]o\s+(?:foi\s+)?encontrad/i;

// Segmento inteiro (`/login`, `/cas/login`, `/auth/`): `/acesso-a-informacao` e
// `/entrar-em-contato` não contam.
const LOGIN_PATH = /\/(?:login|logon|signin|sign-in|entrar|auth|sso|cas|autenticacao)(?:$|[/.?])/i;

const MIN_TEXT = 10;
const CONTENT_WAIT_MS = 5_000;

/** O caminho (e a consulta) sugerem tela de login. */
export const looksLikeLoginUrl = (url: string) => {
  try {
    const u = new URL(url);
    return (
      LOGIN_PATH.test(u.pathname) || /[?&](?:next|redirect|return(?:url|_to)?)=/i.test(u.search)
    );
  } catch {
    return false;
  }
};

const redirected = (from: string, to: string) => {
  try {
    return new URL(from).pathname !== new URL(to).pathname;
  } catch {
    return false;
  }
};

/**
 * Por que a página aberta não serve para a auditoria; `null` se serve. A mensagem começa por um
 * prefixo fixo que `classifyFailure` (contracts) reconhece.
 */
export function unusablePageReason(facts: PageFacts, requestedUrl: string, finalUrl: string) {
  const short = facts.textLength < 1_500;
  if (
    CHALLENGE_TEXT.test(facts.title) ||
    (short && (facts.challengeMarkup || CHALLENGE_TEXT.test(facts.text)))
  ) {
    return `Desafio antirrobô no próprio portal: a página aberta é uma verificação ("${facts.title || 'sem título'}"), não o conteúdo. Fica sem dado; o sistema não tenta contornar o bloqueio.`;
  }
  if (
    !looksLikeLoginUrl(requestedUrl) &&
    ((redirected(requestedUrl, finalUrl) && looksLikeLoginUrl(finalUrl)) ||
      (facts.passwordFields > 0 && short))
  ) {
    return `A página exige login: o portal levou para ${finalUrl}. Área autenticada fica fora da coleta (seção 3 do plano).`;
  }
  if (NOT_FOUND_HEADING.test(facts.title) || NOT_FOUND_HEADING.test(facts.h1)) {
    return `404 disfarçado: o portal respondeu 200, mas a página diz que não existe ("${facts.h1 || facts.title}"). A rota pode ter mudado: revise a rota desta função.`;
  }
  if (isEmpty(facts)) {
    return 'A página abriu sem conteúdo (quase nenhum texto nem imagem). O conteúdo pode depender de um script que não carregou.';
  }
  return null;
}

const readFacts = (page: Page) => page.evaluate<PageFacts>(browser(FACTS, null));

const isEmpty = (facts: PageFacts) => facts.textLength < MIN_TEXT && facts.media === 0;

const navigatedAway = (err: unknown) =>
  err instanceof Error && /Execution context was destroyed|navigation/i.test(err.message);

/**
 * Espera o conteúdo assentar e devolve o motivo de não auditar a página, ou `null`. Se um script
 * redirecionar no meio (meta refresh, `location.href`), espera a nova página e confere de novo.
 * Página vazia ganha mais 5 s: conteúdo que chega por script depois da rede ociosa.
 */
export async function settleAndCheck(page: Page, requestedUrl: string): Promise<string | null> {
  for (let attempt = 0; ; attempt++) {
    try {
      await settle(page);
      let facts = await readFacts(page);
      const deadline = Date.now() + CONTENT_WAIT_MS;
      while (isEmpty(facts) && Date.now() < deadline) {
        await page.waitForTimeout(500);
        facts = await readFacts(page);
      }
      return unusablePageReason(facts, requestedUrl, page.url());
    } catch (err) {
      if (attempt >= 2 || !navigatedAway(err)) throw err;
      await page.waitForLoadState('load', { timeout: 15_000 }).catch(() => {});
      await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
    }
  }
}
