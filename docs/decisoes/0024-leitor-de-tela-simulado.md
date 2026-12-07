# 0024 — Leitor de tela simulado

- **Status:** aceita
- **Data:** 07/12/2026

## Contexto

O achado do axe diz *o que* está errado no código ("link sem nome"), mas não mostra o efeito
para quem usa leitor de tela. O autor pediu uma forma de "ouvir" a página dentro do sistema.

## Decisão

1. Na coleta, logo depois do axe e com a página no mesmo estado avaliado, o motor percorre o DOM
   na ordem do documento e grava, para cada parte, o que um leitor de tela recebe: papel (link,
   botão, título nível N, imagem, lista com N itens, região), nome acessível e estado (marcado,
   expandido, obrigatório, indisponível, atual). Usa as funções do próprio axe que ficam na página
   (`accessibleTextVirtual`, `getRole`, `isVisibleToScreenReaders`, `getSelector`): o nome é o
   mesmo que o axe usou para reprovar, e o seletor é o mesmo dos achados.
2. Texto em linha vira um trecho só, interrompido pelo link ou botão no meio (como o modo de
   navegação do NVDA); rótulo que envolve o campo é lido uma vez, como nome do campo.
3. Arquivo à parte, `<coleta>/<página>.leitor.json.gz`, nunca no banco. Teto de 2.000 itens e
   8 s; se passar, a leitura é marcada como incompleta. Falha na leitura nunca derruba a página.
4. No visualizador: cada achado mostra "O leitor de tela diz (simulação)" com a frase em
   português; e o painel "Leitor de tela (simulação)" percorre a página com filtros (títulos,
   links, botões e campos, imagens, regiões, sem nome), setas para cima e para baixo, uma caixa
   azul sobre o item na página e, se o navegador permitir, leitura em voz alta (pt-BR).
5. Vale só para coletas novas; coletas antigas não têm o arquivo e o painel não aparece.

## Por quê

Mostra o impacto do achado sem exigir que o leitor do relatório saiba usar NVDA. Reaproveitar o
axe evita uma segunda implementação do cálculo de nome acessível, que daria respostas diferentes
das dos achados.

## Limites

É aproximação: cada leitor (NVDA, JAWS, VoiceOver) anuncia do seu jeito, e a página salva roda
sem os scripts do portal. Não entra em métrica nenhuma. A verificação com leitor de tela real
continua na camada manual (ADR 0008).
