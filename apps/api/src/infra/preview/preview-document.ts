import { randomBytes } from 'node:crypto';
import { OVERLAY_SCRIPT } from './overlay-script.js';

// Página da coleta reaberta com as marcações dos achados (ADR 0018). O HTML é o snapshot salvo
// (o DOM depois do carregamento, o mesmo que o axe avaliou); estilos, imagens e fontes vêm do
// portal na hora, pelo <base>. Nada do portal roda: a CSP só deixa executar o script de marcações
// (pelo nonce), e o documento fica num sandbox sem a origem do sistema (sem cookies nem API).

export interface PreviewDocument {
  html: string;
  /** Cabeçalho Content-Security-Policy da resposta; leva o nonce do script de marcações. */
  csp: string;
}

/** Só http(s): o endereço vem do resultado do axe, mas um `javascript:` aqui seria desastroso. */
function safeBaseUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.href : null;
  } catch {
    return null;
  }
}

const escapeAttr = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * Monta o documento de visualização. Só acrescenta nós no fim do <head> e no começo dele (o
 * <base>, que precisa vir antes de qualquer endereço): os seletores do axe apontam para o <body>
 * e continuam valendo. `<meta http-equiv>` de refresh e de CSP perdem o efeito (o primeiro
 * levaria o quadro para fora; o segundo bloquearia o script de marcações) sem sair do lugar.
 */
export function buildPreviewDocument(snapshotHtml: string, pageUrl: string): PreviewDocument {
  const nonce = randomBytes(16).toString('base64');
  const base = safeBaseUrl(pageUrl);

  let html = snapshotHtml.replace(
    /(<meta\b[^>]*?\b)http-equiv(\s*=\s*["']?\s*(?:refresh|content-security-policy)\b)/gi,
    '$1data-auditoria-http-equiv$2',
  );

  const head = base ? `<base href="${escapeAttr(base)}">` : '';
  const tail = `<script nonce="${nonce}">${OVERLAY_SCRIPT}</script>`;
  const headOpen = /<head\b[^>]*>/i.exec(html);
  if (headOpen) {
    const at = headOpen.index + headOpen[0].length;
    html = html.slice(0, at) + head + html.slice(at);
    const headClose = /<\/head\s*>/i.exec(html);
    html = headClose
      ? html.slice(0, headClose.index) + tail + html.slice(headClose.index)
      : html.slice(0, at + head.length) + tail + html.slice(at + head.length);
  } else {
    html = `<head>${head}${tail}</head>${html}`;
  }

  const csp = [
    "default-src 'none'",
    `script-src 'nonce-${nonce}'`,
    "style-src * data: blob: 'unsafe-inline'",
    'img-src * data: blob:',
    'font-src * data:',
    'media-src * data: blob:',
    "connect-src 'none'",
    "frame-src 'none'",
    "object-src 'none'",
    "form-action 'none'",
    base ? `base-uri ${new URL(base).origin}` : "base-uri 'none'",
    "frame-ancestors 'self'",
    // Mesmo aberto fora do quadro, o documento fica sem origem: sem cookies, sem a API.
    'sandbox allow-scripts',
  ].join('; ');

  return { html, csp };
}
