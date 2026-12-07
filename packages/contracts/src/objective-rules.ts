// Regras objetivas (ADR 0025): o axe só reprova quando falta algo no código (atributo ausente,
// valor fora da lista da especificação, nome acessível vazio). Não há julgamento de contexto, então
// "falso positivo" não se aplica: o auditor confirma, e a marcação como falso positivo é recusada.
// Ficam fora as regras que dependem de cor, tamanho, posição ou estrutura montada por script
// (contraste, alvo de toque, filhos de ARIA, interativo aninhado...), em que o axe pode errar.

export const OBJECTIVE_RULES: readonly string[] = [
  // Documento e idioma
  'document-title',
  'html-has-lang',
  'html-lang-valid',
  'html-xml-lang-mismatch',
  'valid-lang',
  'meta-refresh',
  'meta-viewport',
  // Texto alternativo
  'image-alt',
  'input-image-alt',
  'area-alt',
  'object-alt',
  'svg-img-alt',
  'role-img-alt',
  'server-side-image-map',
  // Nome acessível de controles e quadros
  'link-name',
  'button-name',
  'input-button-name',
  'select-name',
  'frame-title',
  'aria-command-name',
  'aria-input-field-name',
  'aria-toggle-field-name',
  'aria-meter-name',
  'aria-progressbar-name',
  'aria-tooltip-name',
  // ARIA conferido contra a especificação
  'aria-valid-attr',
  'aria-valid-attr-value',
  'aria-allowed-attr',
  'aria-required-attr',
  'aria-prohibited-attr',
  'aria-roles',
  'aria-hidden-body',
  'duplicate-id-aria',
  // Estrutura de listas
  'list',
  'listitem',
  'definition-list',
  'dlitem',
  // Elementos obsoletos
  'blink',
  'marquee',
];

/** O axe pode errar nesta regra? Nas objetivas, não: falso positivo não se aplica. */
export const canBeFalsePositive = (ruleId: string) => !OBJECTIVE_RULES.includes(ruleId);
