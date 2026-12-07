# 0021 — Confirmar de uma vez as sugestões de rota sem dúvida

- **Status:** aceita
- **Data:** 07/12/2026

## Contexto

Na revisão de rotas, o auditor confirma uma por uma as 13 funções de cada instituição, mesmo
quando a descoberta já achou a página certa com relevância alta.

## Decisão

Quando duas ou mais funções a revisar têm uma sugestão de relevância **alta** (≥ 70, o selo
"Alta") e nenhuma outra sugestão alta concorrendo, a tela oferece "Revisar e confirmar as N". O
auditor vê a lista (função → endereço, com link para abrir) e confirma com um clique. O resto
segue para a revisão uma a uma. Cada rota passa pelo mesmo `PATCH /routes/:id` da confirmação
individual.

## Por quê

A regra "sugestão nunca é aplicada sem confirmação do auditor" (seção 3) continua valendo: nada
muda sem o clique, e a lista aparece antes. Só entram sugestões sem ambiguidade; empate ou
relevância média continuam pedindo decisão. A relevância só ordena e filtra o que o auditor vê; a
decisão continua dele.
