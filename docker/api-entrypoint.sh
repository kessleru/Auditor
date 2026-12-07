#!/bin/sh
# Prepara o banco e sobe a API. O seed é idempotente: no primeiro start cria o SQLite em
# /app/data com as funções de página, as tarefas-alvo e a Rede Federal; depois não muda nada.
set -e
node apps/api/dist/cli/db-seed.js
exec node apps/api/dist/server.js
