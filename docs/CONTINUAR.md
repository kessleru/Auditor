# Onde parou (12/12/2026) — para a próxima sessão continuar

Branch de trabalho: `ccr-41070980-4c3blj`, sempre com PR e merge na `main` ao fim de cada entrega
(commits em nome do autor, sem atribuição a IA). Decisões de método (seção 3 do plano) **não mudam
sem o autor**. Rodar só os testes afetados (o autor pediu para poupar o limite).

## Entregue nesta sessão (PRs #35–#45)

- Regras objetivas: sem falso positivo (ADR 0025) e confirmadas na coleta, fora da validação (ADR 0026).
- Narrador do leitor simulado: melhor voz pt-BR do navegador, voz/velocidade, leitura em sequência.
  Voz offline (Piper) **descartada pelo autor** (usa a voz do Chrome).
- Tarefas-alvo: resumo ao iniciar; gravação automática num Chromium visível que conta interações,
  tempo, caminho e profundidade (ADR 0027); motivo da dificuldade com as 10 heurísticas de Nielsen
  e motivos de conteúdo (ausente, quebrado, desatualizado), com explicação e exemplo (ADR 0029).
- Verificação assistiva só na página inicial (ADR 0028); régua de Crítico/Moderado na metodologia.
- Limpeza visual das telas de inspeção e do visualizador.
- `auditoria.sh`: empresta a tela para a gravação; `parar` remove os contêineres; `desinstalar`
  apaga imagens e cache; `atualizar` monta com as imagens locais se o Docker Hub não responder.
- Revisão de rotas: página confirmada para uma função não é mais tirada dela em silêncio por outra
  (`ROUTE_IN_USE`). Versão com data e hora, também na tela de entrar.

Observação do ambiente do autor: o IPv6 da rede dele não funciona e trava o Docker Hub; a saída é
`sudo sysctl -w net.ipv6.conf.all.disable_ipv6=1` durante o `atualizar` (volta com `=0`).

## Próxima tarefa: descoberta de rotas muito mais certeira

Pedido do autor: "o sistema tem que acertar muito melhor as rotas para evitar de eu ter que ficar
procurando na mão". Sugestão continua sendo só sugestão (nunca confirmar sozinho) e o crawler
continua com as regras da seção 3.1 (mesma origem, profundidade 2, teto 200 URLs, 1,5 s por host,
robots.txt, user-agent identificável).

1. **Medir antes de mexer.** O banco do autor tem só 2 instituições revisadas (12 funções achadas
   pelo crawler, NAPNE informado à mão, horários de aula ausente) — pouco para gabarito. Montar um
   gabarito maior: rodar `npm run discover -- --all` (só imprime candidatas) e comparar com as
   rotas que o autor confirmar; o indicador "acerto da sugestão de função" (`/indicadores`) já mede
   a 1ª sugestão. Guardar o resultado como fixture para teste de regressão (sem rede nos testes).
   Rodar contra portais reais pede o contato do user-agent: **perguntar ao autor** antes, e nunca
   usar o e-mail dele numa sessão na nuvem sem autorização.
2. **Ideias, na ordem do retorno esperado:**
   - Rastreamento por prioridade dentro do teto de 200: visitar primeiro os links cujo texto ou
     caminho bate com as palavras-chave das funções ainda sem candidata.
   - Menus montados por JavaScript: extrair os links da página inicial renderizada no Chromium
     (uma página só, dentro do intervalo por host), além do HTML cru.
   - Padrões do Portal Padrão do governo (Plone) e do WordPress usados pelos IFs:
     `/acesso-a-informacao`, `/assuntos-estudantis`, `/ouvidoria`, `/campus`, etc.
   - Sinais além do texto do link: `<title>`, `<h1>`, trilha (breadcrumb) e caminho da URL, com
     sinônimos por função (`FUNCTION_KEYWORDS` em `infra/crawler/suggest-function.ts`).
   - Aprender com as confirmações: caminho confirmado num IF vira pista para os outros.
   - Explicar na tela por que cada candidata foi sugerida (texto do link, título, caminho).
3. Registrar a mudança numa ADR (atualizar a 0002/0011) e manter `discover.test.ts` com fixtures.
