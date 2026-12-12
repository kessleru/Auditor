# 0027 — Gravação automática das tarefas-alvo

- **Status:** aceita (pedido do autor)
- **Data:** 12/12/2026

## Contexto

Nas tarefas-alvo o auditor executava a tarefa no portal e, ao mesmo tempo, apertava "+1 clique",
anotava o caminho e contava a profundidade. Dividir a atenção atrasa a tarefa e deixa a contagem
sujeita a esquecimento. A página do sistema não consegue observar outra janela de outro site
(isolamento entre origens do navegador), então a contagem não podia sair da tela de inspeção.

## Decisão

1. "Começar gravando" abre um Chromium **visível**, pelo Playwright já usado na coleta, na página
   inicial do portal (`infra/recorder/task-recorder.ts`). O tempo começa com a página inicial na tela.
2. **Interação** = clique (ou Enter/espaço, que o navegador transforma em clique) em elemento
   clicável (link, botão, `summary`, rótulo, caixa de seleção e papéis ARIA equivalentes), escolha
   numa lista (`select`) ou envio de formulário sem clique (Enter na busca). Só eventos de pessoa
   (`isTrusted`); gestos a menos de 600 ms contam uma vez (rótulo que repassa o clique, botão que
   envia o formulário). Rolar, passar o mouse, clicar em área vazia e digitar não contam.
3. **Caminho** = páginas carregadas na janela, na ordem (título; sem título, o endereço).
   **Profundidade** = níveis do início até a página atual; voltar a uma página já vista corta o
   caminho até ela, então idas e voltas não aumentam a profundidade.
4. "Cheguei" e "Desisti" param; o limite (5 min ou 15 interações) e fechar a janela também. No
   limite o resultado já vem como interrompida. Os números vão para o formulário, que o auditor
   confere e salva como antes; a gravação fica só em memória.
5. O navegador só abre onde o sistema roda com tela (no computador do auditor). Num servidor sem
   tela, a API responde `NO_DISPLAY` e a contagem à mão continua disponível.
6. O navegador é o de uma pessoa usando o portal: sem o user-agent do crawler e sem as regras de
   intervalo da coleta, que valem para acesso automatizado.

## Consequências

- Contagem igual para todas as instituições, sem depender da memória do auditor.
- A definição de interação passa a ser a desta ADR (antes: "cada link ou menu escolhido"); tarefas
  já registradas à mão seguem válidas, mas o texto do TCC deve dizer qual definição vale.
- Voltar pelo botão do navegador não conta como interação (fica fora da página).
