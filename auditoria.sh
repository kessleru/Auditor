#!/usr/bin/env bash
# Auditoria RF no Linux: sobe tudo pelo Docker e mostra o link. Sem executável.
#
#   ./auditoria.sh            sobe (monta as imagens na 1ª vez) e mostra o link
#   ./auditoria.sh parar      para tudo (os dados ficam em data/)
#   ./auditoria.sh auditor    cria a conta de auditor (pede e-mail, nome e senha)
#   ./auditoria.sh logs       acompanha os logs (Ctrl+C sai)
#   ./auditoria.sh status     mostra se está rodando
#   ./auditoria.sh backup     copia banco e snapshots para backups/<data>
#   ./auditoria.sh atualizar  remonta as imagens depois de um git pull
#   ./auditoria.sh limpar     apaga as imagens (os dados em data/ ficam)
#
# Porta: AUDITORIA_PORTA=9090 ./auditoria.sh   (padrão 8080)
set -euo pipefail

RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
COMPOSE_FILE="$RAIZ/docker/docker-compose.yml"
export AUDITORIA_PORTA="${AUDITORIA_PORTA:-8080}"
export AUDITORIA_UID="$(id -u)" AUDITORIA_GID="$(id -g)"
LINK="http://localhost:${AUDITORIA_PORTA}"

if [ -t 1 ]; then
  VERDE=$'\e[32m' AMARELO=$'\e[33m' VERMELHO=$'\e[31m' NEGRITO=$'\e[1m' FIM=$'\e[0m'
else
  VERDE='' AMARELO='' VERMELHO='' NEGRITO='' FIM=''
fi
info() { printf '%s==>%s %s\n' "$VERDE" "$FIM" "$*"; }
aviso() { printf '%s!!%s %s\n' "$AMARELO" "$FIM" "$*" >&2; }
erro() { printf '%sErro:%s %s\n' "$VERMELHO" "$FIM" "$*" >&2; exit 1; }

dc() { docker compose -f "$COMPOSE_FILE" "$@"; }

checar_docker() {
  command -v docker >/dev/null 2>&1 || erro "Docker não instalado. No Linux Mint:
  sudo apt install docker.io docker-compose-v2
  sudo usermod -aG docker \$USER   # depois saia da sessão e entre de novo"
  if ! docker info >/dev/null 2>&1; then
    if docker info 2>&1 | grep -qi 'permission denied'; then
      erro "Seu usuário não pode usar o Docker. Rode:
  sudo usermod -aG docker \$USER
e saia da sessão e entre de novo (ou reinicie)."
    fi
    aviso "O Docker está parado; tentando iniciar (pode pedir sua senha)."
    sudo systemctl start docker || erro "Não consegui iniciar o Docker."
  fi
  docker compose version >/dev/null 2>&1 || erro "Falta o plugin compose. Rode:
  sudo apt install docker-compose-v2"
}

preparar() {
  # .env fora do repositório: na 1ª vez nasce do .env.example.
  if [ ! -f "$RAIZ/.env" ]; then
    cp "$RAIZ/.env.example" "$RAIZ/.env"
    info "Criei o .env a partir do .env.example."
  fi
  # Criada aqui, a pasta fica sua (e não do root, como faria o Docker).
  mkdir -p "$RAIZ/data/snapshots"
  # O contêiner grava com o seu usuário: uma pasta data/ do root (de um Docker antigo) trava tudo.
  if [ -n "$(find "$RAIZ/data" ! -user "$(id -u)" -print -quit 2>/dev/null)" ]; then
    erro "Há arquivos em data/ que não são seus. Corrija com:
  sudo chown -R \$USER: \"$RAIZ/data\"
(chown troca o dono; -R faz isso em tudo dentro da pasta)."
  fi
}

esperar_pronto() {
  info "Aguardando a aplicação responder..."
  for _ in $(seq 1 90); do
    if curl -fsS "$LINK/api/v1/health" >/dev/null 2>&1; then return 0; fi
    sleep 2
  done
  aviso "A aplicação não respondeu em 3 minutos. Últimos logs:"
  dc logs --tail 40 >&2
  exit 1
}

tem_auditor() {
  dc exec -T api node -e "
    const D = require('better-sqlite3');
    const db = new D(process.env.DATABASE_PATH, { readonly: true });
    const r = db.prepare(\"SELECT count(*) n FROM users WHERE email <> 'demonstracao@auditoria-rf.invalid'\").get();
    process.exit(r.n > 0 ? 0 : 1);
  " >/dev/null 2>&1
}

criar_auditor() {
  local email nome
  read -rp "E-mail do auditor: " email
  read -rp "Nome exibido: " nome
  [ -n "$email" ] && [ -n "$nome" ] || erro "E-mail e nome são obrigatórios."
  # -it: a senha é pedida no terminal, sem aparecer na tela.
  dc exec -it api node apps/api/dist/cli/create-auditor.js --email "$email" --name "$nome"
}

subir() {
  checar_docker
  preparar
  # Monta só na 1ª vez (ou com `atualizar`): o build consulta o Docker Hub, e o sistema tem de
  # subir sem internet depois de montado.
  if ! docker image inspect auditoria-rf-api:local auditoria-rf-web:local >/dev/null 2>&1; then
    info "Primeira execução: montando as imagens (alguns minutos, só desta vez)."
    dc build
  fi
  dc up -d
  esperar_pronto
  if ! tem_auditor; then
    aviso "Ainda não há conta de auditor. A parte pública já funciona; para entrar, crie uma:"
    if [ -t 0 ]; then
      read -rp "Criar agora? [S/n] " resp
      case "${resp:-s}" in [sS]*) criar_auditor ;; esac
    else
      aviso "rode: ./auditoria.sh auditor"
    fi
  fi
  printf '\n%sPronto!%s Abra: %s%s%s\n' "$VERDE$NEGRITO" "$FIM" "$NEGRITO" "$LINK" "$FIM"
  printf 'Dados em: %s/data   |   Parar: ./auditoria.sh parar\n\n' "$RAIZ"
  if [ -t 1 ] && command -v xdg-open >/dev/null 2>&1 && [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]; then
    xdg-open "$LINK" >/dev/null 2>&1 || true
  fi
}

case "${1:-subir}" in
  subir | up | start) subir ;;
  parar | down | stop) checar_docker; dc stop; info "Parado. Os dados continuam em $RAIZ/data." ;;
  auditor) checar_docker; dc ps --status running api | grep -q api || erro "Suba primeiro: ./auditoria.sh"; criar_auditor ;;
  logs) checar_docker; dc logs -f --tail 100 ;;
  status) checar_docker; dc ps; curl -fsS "$LINK/api/v1/health" >/dev/null 2>&1 && info "No ar em $LINK" || aviso "Fora do ar." ;;
  backup) checar_docker; mkdir -p "$RAIZ/data/backups"
    dc exec -T api node apps/api/dist/cli/backup.js --out /app/data/backups
    info "Backups em $RAIZ/data/backups (copie para fora desta máquina)." ;;
  atualizar) checar_docker; preparar; dc build --pull; dc up -d; esperar_pronto; info "Atualizado: $LINK" ;;
  limpar) checar_docker; dc down --rmi local; info "Imagens removidas. Os dados continuam em $RAIZ/data." ;;
  -h | --help | ajuda) sed -n '2,13p' "$0" | sed 's/^# \{0,1\}//' ;;
  *) erro "Comando desconhecido: $1 (veja ./auditoria.sh ajuda)" ;;
esac
