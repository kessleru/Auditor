# 0018 — Visualizador das páginas com as marcações dos achados

- **Data:** 2026-12-07
- **Fases:** 8 (camada manual) e 9 (resultados)
- **Situação:** aceita; complementa a ADR 0014 (a foto continua, como apoio)

## Contexto

A foto do elemento (ADR 0014) mostra o problema recortado, fora do contexto da página. O autor
pediu o que ferramentas como as extensões de auditoria fazem: abrir a página auditada e marcar por
cima onde está cada problema, com o detalhe ao clicar, sem poluir a página, e com navegação entre as
páginas auditadas do portal, dentro do fluxo de auditoria.

## Decisões

1. **A página é o snapshot da coleta**, não o portal de hoje. O HTML salvo é o DOM que o axe
   avaliou, então os seletores gravados apontam para os mesmos elementos. Estilos, imagens e fontes
   vêm do portal na hora, por um `<base>` com o endereço final da página (o `url` do resultado do
   axe). A interface avisa que eles podem ter mudado. Nenhum arquivo novo é gravado na coleta.
2. **Nada do portal roda.** O documento é servido por `GET /pages/:id/preview` com uma CSP própria:
   só executa o script de marcações (nonce novo a cada resposta), `connect-src`, `frame-src` e
   `form-action` fechados, e `sandbox allow-scripts`, **sem** `allow-same-origin`. O quadro fica sem
   origem, sem os cookies e sem a API, mesmo se aberto fora do sistema. `meta refresh` e
   `meta CSP` do portal perdem o efeito. Links e formulários ficam parados.
3. **O DOM avaliado não muda.** O `<base>` entra no começo do `<head>` e o script no fim dele. As
   caixas ficam num Shadow DOM fechado, preso ao `<html>` e fora do `<body>`, com `all: initial`. O
   CSS do portal não alcança, e os seletores continuam valendo.
4. **Caixas discretas, texto fora.** No quadro, só a borda (contínua = crítico, tracejada =
   moderado: a cor não é a única diferença). O escolhido ganha a borda grossa, o número e o resto
   da página escurecido. Tudo o que se lê fica no painel ao lado: título e descrição em português,
   severidade, critério, em quantas páginas aparece (template), evidência, código, seletor e
   "como corrigir". O painel é a forma acessível de percorrer os mesmos problemas. O quadro tem
   `tabIndex=-1`, e clicar numa caixa leva o foco para os detalhes.
5. **Elemento sem área.** Alvo em quadro incorporado ou shadow DOM (não está no HTML salvo),
   elemento oculto e problema da página inteira (`<html>`, `<head>`) aparecem na lista "sem
   marcação", com o motivo.
6. **Quem vê o quê.** O auditor vê qualquer coleta, com todos os achados (pendentes, confirmados e
   falsos positivos). Na inspeção, a aba "Páginas com marcações" tem a validação no painel (a mesma
   da aba de validação). A visão pública vê só a coleta publicada da instituição (ADR 0006) e só
   achados confirmados. As outras páginas respondem 404.
7. **Navegação.** A página e o achado ficam na URL (`?pagina=` e `?achado=`). Os cartões de problema
   têm "Ver na página", que abre a página do exemplo com ele destacado. Trocar de página entra no
   histórico; trocar de problema, não.

## Consequências

- Recurso do portal que sumiu ou mudou aparece diferente da coleta. O código e o seletor, que são
  os do snapshot, continuam certos. Guardar os recursos na coleta é outra decisão (espaço; ver a
  decisão 10 do CONTINUAR, captura da página inteira).
- Quem abre o visualizador busca estilos e imagens direto no portal: o portal vê o IP de quem vê.
  O `Referer` não vai (`no-referrer`).
- Conteúdo que dependia de script para aparecer depois do carregamento já está no snapshot. O que
  só aparece com interação não aparece, como na coleta.
