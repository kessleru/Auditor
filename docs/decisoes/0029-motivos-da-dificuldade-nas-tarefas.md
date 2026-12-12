# 0029 — Motivos da dificuldade nas tarefas-alvo

- **Status:** aceita (pedido do autor)
- **Data:** 12/12/2026

## Contexto

Tarefa concluída com dificuldade ou interrompida exigia uma das cinco heurísticas de Nielsen
priorizadas (seção 3.4). Dois casos ficavam sem opção certa: a informação que não existe no portal
(não é problema de usabilidade, e marcar uma heurística inflaria as violações) e problemas
descritos por heurísticas fora das cinco (por exemplo, poluição visual, H8).

## Decisão

1. O campo passa a ser **motivo da dificuldade**, em três grupos:
   - heurísticas mais comuns em portais: H1, H2, H3, H4 e H6 (as priorizadas, como antes);
   - outras heurísticas de Nielsen: H5, H7, H8, H9 e H10;
   - motivos de conteúdo, que **não** são problema de usabilidade: informação ausente no portal,
     link quebrado ou página fora do ar, informação desatualizada.
2. Cada opção mostra uma explicação curta; a escolhida mostra também um exemplo de portal.
3. "Informação ausente" vale só depois de conferir, fora do tempo da tarefa, pela busca do portal e
   por busca restrita ao domínio (`site:`), e de anotar onde se procurou.

## Consequências

- Registros antigos continuam válidos (os valores anteriores não mudaram).
- Na análise, os motivos de conteúdo ficam separados das violações de heurística.
