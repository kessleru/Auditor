#!/usr/bin/env bash
# Gera auditoria-rf-linux.tar.gz: só o que o Docker precisa para montar e rodar no Linux.
# Fica de fora o que não roda lá: launcher do Windows (.exe), documentação, CI, testes E2E e
# configurações de editor. Sai do último commit (git archive), então nada local vaza: .env,
# data/ (banco e senhas) e node_modules nunca entram.
#
#   ./scripts/pacote-linux.sh            → ./auditoria-rf-linux.tar.gz
#   ./scripts/pacote-linux.sh /tmp/x.tgz → caminho escolhido
set -euo pipefail

RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SAIDA="${1:-$RAIZ/auditoria-rf-linux.tar.gz}"
cd "$RAIZ"

git archive --format=tar --prefix=auditoria-rf/ HEAD -- \
  ':!launcher' ':!docs' ':!CLAUDE.md' ':!eslint.config.js' ':!.editorconfig' ':!.prettierrc.json' ':!.prettierignore' ':!.github' ':!.githooks' ':!.claude' ':!apps/web/e2e' \
  ':(exclude,glob)**/*.test.ts' ':(exclude,glob)**/*.test.tsx' ':(exclude,glob)**/__fixtures__/**' ':(exclude,glob)**/src/test/**' \
  | gzip -9 > "$SAIDA"

echo "Pacote: $SAIDA ($(du -h "$SAIDA" | cut -f1))"
echo "No outro computador: tar -xzf $(basename "$SAIDA") && cd auditoria-rf && ./auditoria.sh"
