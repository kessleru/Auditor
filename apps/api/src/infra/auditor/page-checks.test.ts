import { describe, expect, it } from 'vitest';
import { looksLikeLoginUrl, unusablePageReason } from './page-checks.js';

// Heurísticas de "não é a página do portal" (ADR 0023): cada uma com o caso que deve pegar e o
// caso parecido que não pode pegar (falso alarme deixaria uma página real sem dado).

const portal = {
  title: 'Ingresso — IFTM',
  h1: 'Ingresso',
  text: 'Processos seletivos do instituto.',
  textLength: 4000,
  media: 5,
  passwordFields: 0,
  challengeMarkup: false,
};
const reason = (over: Partial<typeof portal>, finalUrl = 'https://iftm.edu.br/ingresso') =>
  unusablePageReason({ ...portal, ...over }, 'https://iftm.edu.br/ingresso', finalUrl);

describe('unusablePageReason', () => {
  it('página normal serve', () => {
    expect(reason({})).toBeNull();
  });

  it.each([
    [{ title: 'Just a moment...' }],
    [{ title: 'Attention Required! | Cloudflare' }],
    [{ title: 'Acesso', text: 'Verificando se você é humano. Aguarde.', textLength: 40 }],
    [{ title: 'x', challengeMarkup: true, textLength: 200 }],
  ])('desafio antirrobô: %o', (over) => {
    expect(reason(over)).toMatch(/^Desafio antirrobô/);
  });

  it('frase de bloqueio no meio de uma página longa não é desafio', () => {
    expect(reason({ text: 'Acesso negado a quem não tem matrícula.' })).toBeNull();
  });

  it('redirecionamento para login é área autenticada; o login como rota própria, não', () => {
    expect(reason({}, 'https://iftm.edu.br/accounts/login/?next=/ingresso')).toMatch(
      /^A página exige login/,
    );
    expect(reason({ passwordFields: 1, textLength: 300 })).toMatch(/^A página exige login/);
    expect(
      unusablePageReason(
        portal,
        'https://suap.iftm.edu.br/login',
        'https://suap.iftm.edu.br/login',
      ),
    ).toBeNull();
    // Portal com caixa de senha no meio de muito conteúdo continua sendo o portal.
    expect(reason({ passwordFields: 1 })).toBeNull();
  });

  it('404 disfarçado só pelo título ou h1 inteiro', () => {
    expect(reason({ title: 'Página não encontrada - IFTM' })).toMatch(/^404 disfarçado/);
    expect(reason({ h1: 'Erro 404' })).toMatch(/^404 disfarçado/);
    expect(reason({ text: 'Se a página não foi encontrada, procure o setor.' })).toBeNull();
    expect(reason({ h1: 'Achados e perdidos: itens não encontrados' })).toBeNull();
  });

  it('página vazia, mas imagem sozinha conta como conteúdo', () => {
    expect(reason({ text: '', textLength: 0, media: 0 })).toMatch(/^A página abriu sem conteúdo/);
    expect(reason({ text: '', textLength: 0, media: 1 })).toBeNull();
  });
});

describe('looksLikeLoginUrl', () => {
  it.each([
    ['https://x.edu.br/login', true],
    ['https://x.edu.br/cas/login?service=a', true],
    ['https://x.edu.br/entrar', true],
    ['https://x.edu.br/acesso-a-informacao', false],
    ['https://x.edu.br/entrar-em-contato', false],
    ['https://x.edu.br/institucional/autenticidade', false],
  ])('%s → %s', (url, expected) => {
    expect(looksLikeLoginUrl(url)).toBe(expected);
  });
});
