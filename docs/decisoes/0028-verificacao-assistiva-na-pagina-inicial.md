# 0028 — Verificação assistiva só na página inicial

- **Status:** aceita (decisão do autor)
- **Data:** 12/12/2026

## Contexto

A verificação assistiva (teclado, leitor de tela, ampliação a 200%, legendas e contraste) era
pedida em todas as páginas avaliadas do portal: até 13 páginas × 5 verificações por portal, inviável
para um auditor só.

## Decisão

1. A verificação assistiva é feita só na **página inicial** de cada portal (sem a inicial avaliada,
   na primeira página avaliada). É a mesma página em todas as instituições, e ela reúne o cabeçalho,
   o menu e o rodapé repetidos no portal inteiro.
2. Situação do portal, contagens e barreiras dos relatórios usam só essa página. A API recusa
   registro em outra página (`NOT_ASSISTIVE_PAGE`).
3. Registros feitos antes em outras páginas **ficam no banco** e saem das contagens, para que todos
   os portais sejam medidos do mesmo jeito.

## Consequências

- Portal com a página inicial verificada fica concluído, mesmo que antes faltassem outras páginas.
- Limitação declarada na metodologia: barreiras do conteúdo das páginas internas (formulários,
  documentos, tabelas) não entram na verificação assistiva. Os achados automáticos do axe continuam
  cobrindo todas as páginas.
