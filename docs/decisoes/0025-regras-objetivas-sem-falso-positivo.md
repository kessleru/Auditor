# 0025 — Regras objetivas não aceitam falso positivo

- **Status:** aceita (pedido do autor)
- **Data:** 07/12/2026

## Contexto

Na validação, o auditor pode marcar um achado como falso positivo. Num caso real (link "Mais
notícias" do IFAC), o autor quase marcou como falso positivo um link que de fato não tinha nome
acessível. Em regras que só conferem o código, o axe não interpreta nada: a marcação só serviria
para contrariar a ferramenta por engano.

## Decisão

1. Lista fechada `OBJECTIVE_RULES` em `packages/contracts/src/objective-rules.ts`: regras em que
   o axe reprova só quando falta algo no código ou o valor está fora da especificação — título e
   idioma do documento, texto alternativo, nome acessível de links, botões, campos e quadros,
   atributos e papéis ARIA, estrutura de listas, `meta-refresh`/`meta-viewport` e elementos
   obsoletos.
2. Ficam **fora** (continuam aceitando falso positivo) as regras que dependem de cor, tamanho,
   posição ou estrutura montada por script: `color-contrast`, `target-size`,
   `aria-required-children`/`-parent`, `nested-interactive`, `region`, `scrollable-region-focusable`
   e as demais.
3. A API recusa a marcação (422 `OBJECTIVE_RULE`); a tela não mostra o botão e explica o porquê.
   Confirmar, individualmente ou em lote, continua igual.
4. Falsos positivos já registrados antes desta decisão continuam valendo: nunca são apagados.

## Implicação para a pesquisa

Nessas regras a precisão do axe passa a ser 100% por definição, e não por medição. Na
metodologia do TCC isso deve aparecer como decisão: a validação manual dessas regras confirma o
registro, mas não mede a taxa de falso positivo. A taxa de falso positivo relatada vale só para
as regras fora da lista.
