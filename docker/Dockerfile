# Imagem da API em três estágios, para a final levar só o que roda:
#   deps    → dependências de produção (compila better-sqlite3/argon2 se faltar binário pronto)
#   build   → TypeScript para JavaScript (precisa das devDependencies)
#   runtime → node:22 slim + node_modules de produção + dist + Chromium headless
# Node 22 LTS, a linha fixada no package.json: a imagem oficial do Playwright traz Node 24, e o
# better-sqlite3 e o argon2 só têm binário pronto para a linha 22. Os estágios usam a mesma base
# Debian (bookworm), então os módulos nativos compilados em `deps` rodam no `runtime`.
FROM node:22-bookworm AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/contracts/package.json packages/contracts/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
# O `prepare` da raiz roda no npm ci; fora de um clone git o script não faz nada.
COPY scripts/setup-hooks.mjs scripts/
RUN npm ci --omit=dev --workspace @auditoria-rf/api --workspace @auditoria-rf/contracts \
      --include-workspace-root \
  && npm cache clean --force

FROM node:22-bookworm AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/contracts/package.json packages/contracts/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY scripts/setup-hooks.mjs scripts/
RUN npm ci --workspace @auditoria-rf/api --workspace @auditoria-rf/contracts --include-workspace-root
COPY tsconfig.base.json ./
COPY packages/contracts packages/contracts
COPY apps/api apps/api
RUN npm run build --workspace @auditoria-rf/contracts && npm run build --workspace @auditoria-rf/api \
  && mkdir -p apps/api/demo

FROM node:22-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright \
    HOME=/tmp

COPY --from=deps /app/node_modules node_modules
COPY package.json ./
COPY packages/contracts/package.json packages/contracts/
COPY apps/api/package.json apps/api/
COPY --from=build /app/packages/contracts/dist packages/contracts/dist
COPY --from=build /app/apps/api/dist apps/api/dist
# Pacote de demonstração (ADR 0015), se existir no repositório; vazio, o seed não importa nada.
COPY --from=build /app/apps/api/demo apps/api/demo

# Chromium da versão do playwright fixada no package.json, com as bibliotecas de sistema: o
# headless (coleta) e o completo, que abre na tela para gravar as tarefas-alvo (ADR 0027). Os dois
# são o mesmo build, então a versão do navegador registrada nas coletas não muda.
RUN node node_modules/playwright/cli.js install --with-deps chromium \
  && rm -rf /var/lib/apt/lists/* /tmp/* \
  && chmod -R a+rX /ms-playwright

COPY docker/api-entrypoint.sh /usr/local/bin/api-entrypoint
RUN chmod +x /usr/local/bin/api-entrypoint

EXPOSE 3333
HEALTHCHECK --interval=10s --timeout=5s --start-period=20s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:3333/api/v1/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["api-entrypoint"]
