import { describe, expect, it } from 'vitest';
import { buildPreviewDocument } from './preview-document.js';

const nonceOf = (csp: string) => /'nonce-([^']+)'/.exec(csp)?.[1];

describe('buildPreviewDocument', () => {
  it('põe o <base> no começo do <head> e o script de marcações no fim, com o nonce da CSP', () => {
    const { html, csp } = buildPreviewDocument(
      '<html lang="pt"><head><title>t</title></head><body><img src="a.png"></body></html>',
      'https://www.if-a.edu.br/cursos/',
    );
    expect(html).toMatch(
      /^<html lang="pt"><head><base href="https:\/\/www\.if-a\.edu\.br\/cursos\/"><title>/,
    );
    const nonce = nonceOf(csp);
    expect(nonce).toBeTruthy();
    expect(html).toContain(`<script nonce="${nonce}">`);
    expect(html.indexOf('<script nonce')).toBeLessThan(html.indexOf('</head>'));
    // O corpo, que é o que os seletores do axe apontam, fica intacto.
    expect(html).toContain('<body><img src="a.png"></body>');
  });

  it('nada do portal roda: só o script com nonce, num sandbox sem origem', () => {
    const { csp } = buildPreviewDocument(
      '<html><head></head><body></body></html>',
      'https://x.br/',
    );
    expect(csp).toContain('sandbox allow-scripts');
    expect(csp).not.toContain('allow-same-origin');
    expect(csp).toMatch(/script-src 'nonce-[^']+'(;|$)/);
    expect(csp).toContain("connect-src 'none'");
    expect(csp).toContain("form-action 'none'");
    expect(csp).toContain("frame-ancestors 'self'");
    expect(csp).toContain('base-uri https://x.br');
  });

  it('cada documento tem um nonce novo', () => {
    const a = buildPreviewDocument('<head></head>', 'https://x.br/');
    const b = buildPreviewDocument('<head></head>', 'https://x.br/');
    expect(nonceOf(a.csp)).not.toBe(nonceOf(b.csp));
  });

  it('meta refresh e meta CSP do portal perdem o efeito, sem sair do lugar', () => {
    const { html } = buildPreviewDocument(
      '<html><head><meta http-equiv="refresh" content="0;url=https://mal.example"><meta HTTP-EQUIV=\'Content-Security-Policy\' content="script-src none"></head><body></body></html>',
      'https://x.br/',
    );
    expect(html).not.toMatch(/\shttp-equiv\s*=/i);
    expect(html).toContain('data-auditoria-http-equiv="refresh"');
    expect(html).toContain("data-auditoria-http-equiv='Content-Security-Policy'");
  });

  it('endereço que não é http(s) não vira <base>', () => {
    const { html, csp } = buildPreviewDocument(
      '<html><head></head><body></body></html>',
      'javascript:alert(1)',
    );
    expect(html).not.toContain('<base');
    expect(csp).toContain("base-uri 'none'");
  });

  it('o endereço vai escapado no atributo', () => {
    const { html } = buildPreviewDocument('<head></head>', 'https://x.br/?a="><script>');
    expect(html).not.toContain('"><script>');
  });

  it('documento sem <head> ganha um', () => {
    const { html } = buildPreviewDocument('<p>oi</p>', 'https://x.br/');
    expect(html).toMatch(/^<head><base href="https:\/\/x\.br\/"><script nonce=/);
    expect(html).toContain('</head><p>oi</p>');
  });
});
