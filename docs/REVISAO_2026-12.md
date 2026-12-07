# Revisão de dezembro/2026 — rodar no Linux e estado do Auditor

Revisão feita em 07/12/2026, depois de 2 meses parado (último trabalho: 28/09 e 23/10). Complementa
o `docs/CONTINUAR.md`, que continua valendo para as decisões de método em aberto.

## 1. O que o programa faz (resumo para relembrar)

Plataforma do TCC que audita acessibilidade e usabilidade dos portais dos 42 Institutos Federais e
CEFETs, em duas camadas:

1. **Automatizada** — para cada instituição: descoberta de rotas (robots.txt → sitemap → crawler de
   mesma origem, profundidade 2, até 200 URLs, 1,5 s entre pedidos) → o auditor confirma uma rota por
   função de página (13 funções) → coleta em fila (Playwright abre cada página, espera `networkidle`,
   roda o axe-core 4.13.0 com WCAG 2.x A/AA, salva passes/violations/incomplete/inapplicable,
   snapshot `.html.gz` e foto de cada elemento reprovado).
2. **Manual** — subamostra de páginas, validação de cada problema (confirmar ou falso positivo com
   justificativa, nunca apagado), tarefas-alvo e verificação com tecnologia assistiva.

Saídas: visão pública (só achados confirmados, coleta mais recente por instituição), comparativo
pelo núcleo comum de funções, cobertura ao lado, CSV com dicionário, indicadores do auditor.
Conformidade = `passes / (passes + violations)`; portal que falhou = sem dado (nunca 0%).

## 2. Como rodar agora (Linux Mint)

```bash
./auditoria.sh          # 1ª vez monta (~5–10 min); depois sobe em segundos e mostra o link
./auditoria.sh auditor  # cria a conta para entrar
./auditoria.sh parar
```

O banco **já existia** no projeto: SQLite em `data/auditoria.sqlite` (snapshots em
`data/snapshots/`). Ele nasce sozinho na primeira subida, com as tabelas, as 13 funções, as
tarefas-alvo e as 42 instituições. Nada foi trocado de banco.

## 3. O que foi verificado nesta revisão

| Verificação | Resultado |
| --- | --- |
| `npm run lint` | ok |
| `npm run typecheck` | ok |
| `npm test` | ok — api 447, web 106, contracts 41 |
| CI no GitHub | verde nos últimos 5 runs (último: 23/10, `main`) |
| Imagens Docker (antes não tinham sido montadas: ver CONTINUAR) | montam; API 1,31 GB (antes 3,85 GB), front 94 MB |
| Subida completa pelo `auditoria.sh` | banco criado, seed aplicado, healthcheck ok, front em `:8080` |
| Motor dentro do contêiner | Chromium 153.0.8010.12 + axe 4.13.0 acham `image-alt` numa página de teste |
| Login, conta de auditor, backup, parar/subir de novo | ok |
| `pacote-linux.sh` | 336 KB; as duas imagens montam a partir dele |

Não verificado aqui: coleta contra portais reais (a rede deste ambiente bloqueia os portais) e a
subida em uma máquina Linux Mint de verdade (permissões de `data/`, grupo `docker`).

## 4. Achados desta revisão

### Corrigidos agora

- [x] **Imagem da API inchada (3,85 GB):** devDependencies, base Debian completa e o Chromium
  completo, que o modo headless nem usa. Agora: 3 estágios, `node:22-bookworm-slim`,
  `--only-shell` → 1,31 GB. Mesma versão do Playwright e do Chromium (regra 3.x: versões fixas).
- [x] **Comando de backup do README não funcionava no contêiner** (`npm run backup` usa `tsx`, que é
  devDependency). Agora `./auditoria.sh backup` chama o JS compilado.
- [x] **`/dev/shm` de 64 MB** (padrão do Docker) derruba o Chromium em páginas pesadas → `shm_size: 1gb`.
- [x] **Contêiner rodava como root:** no Linux, `data/` ficaria do root. Agora roda com o seu usuário.
- [x] **API publicada na rede (`0.0.0.0:3333`) e front em todas as interfaces**, com cookie de sessão
  sem `Secure` (HTTP). Agora só o front, só em `127.0.0.1`.
- [x] **Seed manual depois de subir** (o `.exe` fazia isso). Agora o contêiner faz ao iniciar.
- [x] **Sem healthcheck:** o nginx podia subir antes da API. Agora espera a API ficar saudável.

### Para fazer (por prioridade)

**Alta — afeta o TCC**

- [ ] **Não há dados de demonstração.** `apps/api/demo/` não existe no repositório: o README diz
  que "a apresentação abre com dados", mas o seed não importa nada. Rodar no seu computador (a
  nuvem bloqueia os portais): descobrir, confirmar rotas, coletar 3 portais, validar e
  `npm run demo:export -- --collections=<ids>` (passos no CONTINUAR, "Falta: dados da demonstração").
  IFTM e IFMG bloqueiam com Radware: escolher outros 3.
- [ ] **11 decisões de método em aberto** (CONTINUAR, "Decisões do autor"). As que mais mexem nos
  números: (1) espera `networkidle` — portal com conexão permanente vira "sem dado"; (4) chave do
  agrupamento de problemas (`p` genérico junta textos diferentes); (11) "coleta mais recente"
  ordenada pelo término deixa uma coleta antiga reaberta passar à frente de uma nova.
- [ ] **Conformidade pública conta achados ainda não validados.** A visão pública conta só problemas
  *confirmados*, mas a conformidade (`adjustedCounts` em `modules/reports/metrics.ts`) só desconta
  falsos positivos: um achado pendente reduz a nota pública. Pode ser intencional (a nota é do
  axe, a contagem é do auditor) — decidir e escrever na `/metodologia` e na ADR 0003.
- [ ] **Congelar versões antes da coleta final.** Já existem axe-core 4.14.1 e Playwright 1.65.2.
  Regra: **não atualizar** durante a coleta. Decidir se atualiza *antes* (e reroda tudo) ou fica
  em 4.13.0/1.63.0 até o fim; registrar a escolha.

**Média — segurança e manutenção**

- [ ] `npm audit --omit=dev`: `body-parser` 2.0–2.3 (DoS por corpo comprimido, *high*) e
  `cross-spawn` 7.0–7.1 (*critical*, só Windows). `npm audit fix` resolve sem tocar no axe nem no
  Playwright; rodar testes depois. Risco baixo enquanto o site só abre em `127.0.0.1`.
- [ ] Senha mínima: o `.exe` versionado exige 12 caracteres e o código aceita 6 (CONTINUAR). Se o
  Windows não for mais usado, remover `launcher/` do repositório; senão, recompilar.
- [ ] `.env.example` vem com `NODE_ENV=development`. No Docker é sobrescrito para `production`;
  fora dele, confere com quem roda `npm run dev`. Deixar como está, mas não usar esse `.env` num
  servidor.
- [ ] Se for expor na rede (apresentação em outra máquina): colocar HTTPS na frente (o cookie só
  vira `Secure` com HTTPS) e trocar a porta em `docker-compose.yml` conforme o comentário.

**Baixa — conferir na sua máquina**

- [ ] Rodar `./auditoria.sh` no Linux Mint e conferir: grupo `docker`, `data/` com o seu usuário,
  link abrindo sozinho.
- [ ] Fazer uma coleta real de 1 instituição pela interface e conferir o progresso por SSE através
  do nginx (`proxy_buffering off`).
- [ ] `./auditoria.sh backup` e copiar `data/backups` para fora do computador antes de cada rodada.
- [ ] Atualizar o `docs/CONTINUAR.md` quando as decisões em aberto forem tomadas (próxima ADR: 0022).

## 5. Mudanças desta revisão

- `docker/Dockerfile`: 3 estágios, runtime slim, Chromium headless, healthcheck, entrypoint.
- `docker/api-entrypoint.sh`: seed idempotente + servidor.
- `docker/docker-compose.yml`: nome do projeto, usuário do host, porta configurável
  (`AUDITORIA_PORTA`), só `127.0.0.1`, `shm_size`, `init`, espera a API saudável.
- `auditoria.sh`: subir/parar/auditor/logs/status/backup/atualizar/limpar.
- `scripts/pacote-linux.sh`: tarball só com o necessário para o Linux.
- `README.md`: seção Linux.
- `./auditoria.sh atualizar`: baixa só o que mudou, com backup e aviso de troca do motor.
- Menos trabalho manual: confirmação em lote por regra (ADR 0019), novas tentativas automáticas da
  descoberta e das páginas (ADR 0020), confirmação em lote das rotas sem dúvida (ADR 0021).
