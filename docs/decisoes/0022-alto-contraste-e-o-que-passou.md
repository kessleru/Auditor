# 0022 — Modo alto contraste do portal, o que passou e achados agrupados

- **Status:** aceita
- **Data:** 07/12/2026

## Contexto

Muitos portais da Rede Federal têm um botão "Alto contraste" na barra de acessibilidade. O axe
avalia só a página como ela abre, então os problemas de contraste aparecem mesmo quando o portal
oferece a versão alternativa. Pela técnica G174 do W3C, a versão alternativa conta se o botão for
legível e se ela própria cumprir os critérios.

No visualizador, o auditor só via o que reprovou. Para conferir o trabalho do axe à mão, faltava
ver o que passou. E páginas com dezenas de achados da mesma regra (contraste de link) deixavam a
lista longa demais.

## Decisão

- **Alto contraste automático.** Depois de toda a avaliação principal (axe, snapshot, fotos), o
  motor procura um controle visível (`a`, `button`, `[role=button]`, `input`) cujo nome tenha
  "alto contraste" ou "high contrast". Se achar, verifica se o próprio botão reprovou em contraste,
  clica, espera a página assentar e roda de novo **só** a regra `color-contrast`. O resultado
  (antes, depois, se a aparência mudou, até 20 elementos ainda reprovados) vai para
  `collection_pages.high_contrast_json`. O teste tem limite de 25 s e nunca derruba a página: no
  pior caso fica registrado o erro.
- **A métrica principal não muda.** A conformidade continua sendo a da página como ela abre. O
  alto contraste aparece à parte, só para o auditor, no painel do visualizador.
- **O que passou.** `GET /pages/:id/passes` lê o resultado bruto do axe já salvo e lista as regras
  aprovadas (título em português, critérios WCAG, quantidade, até 50 elementos), com o mesmo
  acesso da página salva. No painel, uma tabela fechada por padrão; "Mostrar" desenha caixas
  verdes tracejadas sobre os elementos aprovados, num grupo separado das caixas de problema.
- **Achados agrupados por regra.** A lista do painel vira grupos que abrem e fecham (`<details>`),
  com a contagem. O número de cada achado não muda, então a caixa na página continua batendo com
  o item da lista. Escolher um problema abre o grupo dele.

## Por quê

- Reaproveita o que já existe: o mesmo navegador, a mesma página carregada e o mesmo axe fixado.
  Não há nova requisição ao portal além do que o próprio clique dispara.
- Separar o alto contraste da métrica principal mantém a comparação entre instituições válida:
  quem usa o portal chega na versão padrão, e nem todo portal tem o botão.
- Listar o que passou não cria dado novo: é o `passes` que já era salvo (seção 3 do plano).

## Limites

- Só coletas feitas depois desta versão têm o teste de alto contraste. Coletas antigas mostram o
  resto normalmente.
- Botão só com ícone, sem texto, `alt`, `title` ou `aria-label`, não é encontrado.
- Se o botão leva para outra página do mesmo domínio, a medição é dessa página. O painel avisa
  quando o clique não mudou a aparência, para conferir à mão.

## Adendo (07/12/2026): ver a página no modo alto contraste

A coleta também grava o HTML da página já no modo alto contraste
(`<coleta>/<página>.alto-contraste.html.gz`, fora do JSON do banco). O visualizador do auditor ganha
a escolha "Versão: Padrão / Alto contraste do portal". No modo alto contraste, as caixas marcam os
elementos que continuam reprovados (até 50), e a lista do painel troca para eles. É só para o
auditor e não entra na conformidade nem na validação. Coletas anteriores não têm essa versão.
