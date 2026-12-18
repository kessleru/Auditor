<p align="center">
  <img src="./docs/banner.svg" alt="Auditoria RF — acessibilidade e usabilidade dos portais da Rede Federal" width="100%">
</p>

<p align="center">
  Plataforma que audita os portais dos Institutos Federais em duas camadas: varredura automatizada com axe-core e inspeção manual guiada, gerando relatórios orientados à correção.
</p>

<p align="center">
  <a href="https://playwright.dev/"><img alt="Testes: Vitest e Playwright" src="https://img.shields.io/badge/testes-Vitest%20%2B%20Playwright-1B7A55?labelColor=21211F"></a>
  <a href="https://nodejs.org/"><img alt="Node 22 LTS" src="https://img.shields.io/badge/Node-22%20LTS-1F4FA8?labelColor=21211F"></a>
  <a href="https://www.typescriptlang.org/"><img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-strict-1F4FA8?labelColor=21211F"></a>
  <a href="https://www.w3.org/TR/WCAG22/"><img alt="WCAG 2.2 nível AA" src="https://img.shields.io/badge/WCAG-2.2%20AA-1B7A55?labelColor=21211F"></a>
  <a href="https://github.com/dequelabs/axe-core"><img alt="axe-core 4.13.0" src="https://img.shields.io/badge/axe--core-4.13.0-8A5300?labelColor=21211F"></a>
  <a href="./docs/PLANO_DE_IMPLEMENTACAO.md"><img alt="Pesquisa acadêmica no IFTM" src="https://img.shields.io/badge/Pesquisa-IFTM-5C5C57?labelColor=21211F"></a>
</p>

---

## Linux: um comando, só Docker

```bash
./auditoria.sh            # monta na 1ª vez, sobe tudo e mostra o link (http://localhost:8080)
./auditoria.sh auditor    # cria a conta de auditor (a senha não aparece na tela)
./auditoria.sh parar      # para e remove os contêineres (nada fica rodando); os dados ficam em data/
```

Com a sessão gráfica aberta, o script deixa a API abrir na sua tela o navegador que grava as tarefas-alvo (só para o seu usuário; o `parar` desfaz). Também: `logs`, `status`, `backup` (em `data/backups`), `versao`, `limpar` (apaga as imagens, não os dados) e `desinstalar` (apaga tudo o que o Docker baixou e montou para o sistema, inclusive as imagens-base e o cache de montagem; na máquina fica só a pasta, com `data/` e `.env`). Outra porta: `AUDITORIA_PORTA=9090 ./auditoria.sh`. O banco nasce sozinho em `data/auditoria.sqlite` na primeira subida, já com as funções de página, as tarefas-alvo e a Rede Federal. Depois de montado, sobe sem internet.

Pré-requisito no Linux Mint/Ubuntu: `sudo apt install docker.io docker-compose-v2` e `sudo usermod -aG docker $USER` (depois saia da sessão e entre de novo). O contêiner grava em `data/` com o seu usuário, e o site só fica acessível no próprio computador (`127.0.0.1`).

Para levar só a versão Linux para outra máquina, sem o `.exe`, documentação nem testes: `./scripts/pacote-linux.sh` gera `auditoria-rf-linux.tar.gz` a partir do último commit (nunca leva `.env` nem `data/`).

### Atualizar sem baixar o zip de novo

```bash
./auditoria.sh atualizar
```

Baixa só o que mudou no GitHub (`main`), faz backup do banco antes, remonta as imagens e sobe de novo. `data/` e `.env` ficam intactos. Se a pasta veio de um zip, na primeira vez ela é ligada ao repositório. Se a atualização trocar a versão do axe-core ou do Playwright, o script avisa e pergunta antes (regra do período de coleta). Ao subir, `./auditoria.sh` avisa quando há versão nova.

O repositório é privado: na primeira vez, entre no GitHub com `sudo apt install gh` (instala a ferramenta do GitHub), `gh auth login` (entra na conta) e `gh auth setup-git` (deixa o `git` usar esse login).

## Windows: abrindo sem linha de comando

Quem só quer usar o sistema abre `launcher/Auditoria RF.exe` (Windows). Ele verifica o Docker Desktop, inicia se estiver parado, monta a aplicação, sobe API e front, aplica os dados iniciais e abre o navegador em `http://localhost:8080` — com uma janela mostrando cada etapa, um botão para criar a conta do auditor e outro para parar tudo depois.

Na primeira execução ele cria o `.env` a partir do `.env.example` — o `.env` não vai para o repositório, e sem ele o Docker nem inicia. Tudo o que ele faz fica registrado em `%LOCALAPPDATA%\AuditoriaRF\launcher.log`, e a janela tem um link para abrir esse arquivo.

Único pré-requisito: [Docker Desktop](https://www.docker.com/products/docker-desktop/). Para recompilar o launcher, `powershell -ExecutionPolicy Bypass -File launcher\build.ps1`; ele usa o compilador C# que já vem no Windows, sem instalar nada.

### Windows pela linha de comando

O `auditoria.cmd` faz no Windows o mesmo que o `auditoria.sh` no Linux (Docker Desktop com WSL2): `.\auditoria.cmd` sobe e abre o navegador; `parar`, `auditor`, `logs`, `status`, `backup`, `atualizar`, `versao`, `limpar`, `desinstalar` e `ajuda` funcionam igual. Ele chama o `auditoria.ps1` liberando scripts só naquela execução. Para `atualizar` é preciso o Git (`winget install Git.Git`); uma pasta copiada sem o `.git` vira clone na primeira atualização. No Windows a gravação automática das tarefas-alvo não abre janela: a contagem de cliques fica à mão.

## Rodando em 3 comandos

Precisa de [Node 22 LTS](https://nodejs.org/) (há um `.nvmrc`) e do Chromium do Playwright.

```bash
npm install                          # o prepare instala o hook de commit
cp .env.example .env                 # preencha CRAWLER_CONTACT_EMAIL
npx playwright install chromium      # navegador usado pelo motor de auditoria

npm run db:migrate && npm run db:seed
npm run create-auditor -- --email voce@iftm.edu.br --name "Seu Nome"
npm run dev                          # API em :3333, front em :5173
```

Sem compilador C++ na máquina (Windows, em geral), o `better-sqlite3` não compila. Nesse caso, suba a API em contêiner:

```bash
./auditoria.sh                       # ou: cd docker && docker compose up -d (front em :8080, data/ persistente)
```

## O que o sistema faz

A pesquisa mede acessibilidade e usabilidade dos portais da Rede Federal com um método que não cabe numa ferramenta automática sozinha. O sistema cobre as duas metades:

**Camada automatizada.** Descobre as rotas de cada portal (robots.txt → sitemap e menu da página inicial → rastreamento até 2 níveis) e ordena as candidatas de cada função por relevância; o auditor confirma quais URLs correspondem a cada uma das 13 funções de página (ou registra que o portal não tem a página), e então cada página é aberta no Chromium e verificada pelo axe-core contra as regras WCAG 2.2 AA. Passes, violations, incomplete e inapplicable são guardados — não só as violações — junto com o HTML renderizado, a versão do axe e a do navegador. A descoberta e a coleta rodam em segundo plano, em filas gravadas no banco que continuam depois de reiniciar a API; a auditoria em montagem fica salva na etapa em que o auditor parou, e "Nova auditoria" volta para ela.

**Camada manual.** Cada achado automatizado é confirmado ou registrado como falso positivo, sempre com justificativa: a taxa de confirmação é um resultado da pesquisa, não um detalhe de implementação. Somam-se tarefas-alvo com o mesmo enunciado em todos os portais e a verificação com teclado, leitor de tela, ampliação a 200%, legendas e contraste.

**Prévia visual.** Na coleta, cada elemento reprovado é fotografado (recorte com margem e contorno de destaque) e, no contraste, as cores, a razão medida e a mínima exigida viram uma amostra do texto. O auditor valida olhando a foto e o código, sem abrir o portal; o público vê a foto dos problemas confirmados. O HTML do portal nunca é injetado na página do sistema.

**Publicação.** Os resultados ficam públicos, com exportação em CSV e dicionário de dados, e uma página que explica o que a nota mede — e o que ela não mede.

**Demonstração.** O `db:seed` importa as coletas de exemplo empacotadas em `apps/api/demo/` (feitas com as ferramentas do próprio sistema e assinadas pela conta "Demonstração", que não entra no sistema). Assim a apresentação abre com dados, sem internet. `DEMO_DATA=false` no `.env` desliga a importação; `npm run demo:export -- --collections=<ids>` gera um pacote novo a partir do banco do `.env`.

## Decisões que definem o projeto

| Decisão | Por quê |
| --- | --- |
| Conformidade = `passes / (passes + violations)` | mede regras aplicáveis, não uma contagem crua de erros |
| Portal que falhou é **ausência de dado** | tratar como 0% inventaria um número e distorceria a média |
| A métrica principal é **problemas distintos** | senão um portal com mais páginas pareceria pior só por ter mais páginas |
| 13 funções essenciais por portal, comparadas pelo **núcleo comum** | cada instituição é medida sobre as mesmas funções; a página que o portal não tem entra na **cobertura** (ex.: 12 de 13), nunca como 0% |
| Problema em ≥ 80% das páginas é **de template** | corrigir uma vez resolve o portal inteiro: é a recomendação de maior retorno |
| Falso positivo **nunca é apagado** | a taxa de confirmação mede o quanto a ferramenta serve sem revisão humana |
| Versões de axe-core e navegador **congeladas** | atualizar muda o conjunto de regras e invalida a comparação entre coletas |
| Uma coleta por vez por domínio, 1,5 s entre requisições | limite ético de carga sobre servidores públicos |

Cada uma está registrada como ADR curto em [`docs/decisoes/`](./docs/decisoes) — são 17 — e detalhada no [plano de implementação](./docs/PLANO_DE_IMPLEMENTACAO.md).

## Acessibilidade do próprio sistema

Uma ferramenta que mede acessibilidade não pode ser inacessível. O projeto se audita:

- os testes de componente rodam **axe em cada tela** (Vitest + Testing Library);
- `npm run dogfood` roda o **próprio motor de auditoria contra o front** e sai com erro se houver achado crítico;
- o ESLint roda `jsx-a11y` em modo estrito;
- nenhum texto abaixo de 13 px, cor nunca é a única informação, foco movido para o `<h1>` a cada rota, alvos de no mínimo 24×24 px e `prefers-reduced-motion` respeitado.

## Stack

| Camada | Escolha |
| --- | --- |
| Front | [React 19](https://react.dev/), [Vite 8](https://vite.dev/), [Tailwind CSS v4](https://tailwindcss.com/), TanStack Query, React Hook Form |
| API | [Express 5](https://expressjs.com/), [Drizzle ORM](https://orm.drizzle.team/) sobre SQLite (`better-sqlite3`), Zod, argon2 |
| Auditoria | [Playwright 1.63](https://playwright.dev/) + [axe-core 4.13](https://github.com/dequelabs/axe-core) |
| Compartilhado | `@auditoria-rf/contracts`: o mesmo schema Zod valida a entrada na API e tipa a resposta no front |
| Testes | Vitest, Supertest, Testing Library, `vitest-axe`, Playwright |

## Scripts

| Comando | O que faz |
| --- | --- |
| `npm run dev` | sobe API (`:3333`) e front (`:5173`) juntos |
| `npm run lint` | ESLint + `prettier --check` |
| `npm run typecheck` | `tsc --noEmit` em cada workspace |
| `npm test` | testes de unidade e integração |
| `npm run test:e2e` | fluxos principais no navegador (Playwright) |
| `npm run dogfood -- --base <url>` | audita o próprio front; sai com erro se houver achado crítico |
| `npm run discover -- --institution=<sigla>` (ou `--all`) | descobre as rotas nos portais reais e mostra as candidatas por função |
| `npm run collect -- --institution=<sigla>` | executa uma coleta pela linha de comando |
| `npm run create-auditor -- --email <e-mail> --name <nome>` | cria a conta do auditor (não há cadastro público) |
| `npm run db:migrate` / `npm run db:seed` | migrations e dados iniciais (funções, tarefas-alvo, as 42 instituições da Rede Federal e a demonstração) |
| `npm run demo:export -- --collections=<ids>` | empacota coletas em `apps/api/demo/` como demonstração |
| `npm run backup` (ou `-- --out <pasta>`) | copia o banco (cópia online, consistente com a API no ar) e os snapshots para `backups/auditoria-<data>`; guarde fora da máquina |
| `npm run retest -- --institution=<sigla> [--rounds=2]` | teste-reteste: audita as rotas confirmadas mais de uma vez e mede a concordância entre as rodadas (nada é gravado) |
| `npm run fingerprint:report -- --collection=<id>` | mede o agrupamento dos problemas (regra + seletor) contra outras chaves: problemas partidos por `nth-child` e elementos diferentes juntados por um seletor genérico |
| `npm run evidence:backfill` (ou `-- --collection=<id>`) | refaz a evidência de contraste e de tamanho do alvo das coletas antigas, a partir do resultado do axe salvo |

## Estrutura

```
apps/
  api/     Express + SQLite, em camadas por módulo de domínio
           routes → controllers → services → repositories → db
           infra/ crawler, auditor (Playwright + axe), fila, travas, eventos (SSE)
           cli/   descoberta, coleta, criação de auditor, dogfooding — sobre os mesmos services
  web/     React + Vite, organizado por feature, com design system em components/ui
packages/
  contracts/  schemas Zod e tipos compartilhados entre front e API
docker/       imagens da API (Node 22 slim + Chromium headless) e do front (nginx), com volume em data/
auditoria.sh  sobe tudo no Linux pelo Docker e mostra o link
launcher/     launcher gráfico para Windows: sobe tudo com um duplo clique
docs/         plano de implementação e ADRs
```

## Implantação

A demonstração roda local com `docker compose up`, a partir de um banco já populado — não depende de internet nem de terceiros. Faça `npm run backup` periodicamente (no contêiner: `./auditoria.sh backup`) e copie a pasta gerada para fora da máquina. Hospedagem serverless não serve: o Playwright precisa de um navegador instalado e de execuções longas, e o SQLite precisa de um arquivo em disco que sobreviva entre requisições.

## Quando a rede ou um portal bloqueia a ferramenta

| Situação | O que fazer |
| --- | --- |
| A máquina só sai para a internet por proxy (rede do campus) | defina `CRAWLER_PROXY=http://proxy:porta` no `.env`: crawler e navegador da coleta passam a usá-lo |
| Portal com certificado sem a intermediária | nada: a descoberta completa a cadeia pelo AIA, como o navegador |
| Portal lento ou fora do ar | a descoberta tenta de novo uma vez, respeita o `Retry-After` e para depois de 10 falhas seguidas, guardando o que achou |
| robots.txt com erro de servidor (5xx) | a descoberta não prossegue (RFC 9309); tente mais tarde |
| Portal manda a ferramenta para um desafio antirrobô (ex.: `validate.perfdrive.com`) | a descoberta para com a explicação e a coleta registra a página como falha; nenhuma página de outro site é auditada ([ADR 0016](./docs/decisoes/0016-bloqueio-por-protecao-contra-robos.md)) |
| Portal responde 403 à ferramenta (firewall) | **não contornar** (trocar o user-agent feriria o método): registre como ausência de dado ou peça à TI da instituição que libere o user-agent `AuditoriaRF` |
| Ambiente de nuvem sem acesso aos portais (ex.: sessão remota com rede restrita) | libere os domínios `.edu.br`, `.g12.br`, `cefetmg.br` e `cefet-rj.br` nas configurações de rede do ambiente, ou rode na sua máquina |

Detalhes na ADR [0012](./docs/decisoes/0012-robustez-da-coleta.md).

## Limitações conhecidas

- A nota cobre **apenas critérios verificáveis automaticamente**; não atesta conformidade integral com a WCAG 2.2.
- Áreas autenticadas (AVA, SUAP) estão fora do escopo — só páginas públicas são avaliadas.
- Não há testes com participantes humanos; a inspeção assistiva é conduzida pelo pesquisador e não substitui o uso real por pessoas com deficiência.
- A ferramenta se identifica como `AuditoriaRF`: um portal pode servir outra página (ou bloquear) para esse user-agent, e o resultado pode diferir do que o cidadão vê. Não se contorna, porque esconder a identidade feriria o método.
- O intervalo de 1,5 s vale entre páginas; ao abrir cada página, o navegador baixa CSS, scripts e imagens de uma vez, como faz o navegador de qualquer cidadão.
- Só a janela de desktop (1280×800) é auditada; o reflow em telas estreitas fica na verificação manual de ampliação.
- A foto do achado mostra o elemento na janela da coleta: um cabeçalho fixo ou um aviso de cookies pode encobrir parte dele. Coletas anteriores à prévia visual não têm foto.
- Modo escuro fora do escopo: dobraria a verificação de contraste sem ganho para a pesquisa.

## Créditos

Otávio Kessler Ustra — trabalho de pesquisa em Ciência da Computação, Instituto Federal do Triângulo Mineiro (IFTM). Design no [Figma](https://www.figma.com/design/KqdzslCA6CFhZKBCqP4zhf/TCC-%E2%80%94-Auditoria-de-acessibilidade-e-usabilidade).
