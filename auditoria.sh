#!/usr/bin/env bash
# Auditoria RF no Linux: sobe tudo pelo Docker e mostra o link. Sem executável.
#
#   ./auditoria.sh            sobe (monta as imagens na 1ª vez) e mostra o link
#   ./auditoria.sh parar      para e remove os contêineres (nada fica rodando; dados em data/)
#   ./auditoria.sh auditor    cria a conta de auditor (pede e-mail, nome e senha)
#   ./auditoria.sh logs       acompanha os logs (Ctrl+C sai)
#   ./auditoria.sh status     mostra se está rodando
#   ./auditoria.sh backup     copia banco e snapshots para backups/<data>
#   ./auditoria.sh atualizar  baixa a versão nova (só o que mudou), faz backup e sobe de novo
#   ./auditoria.sh versao     mostra a versão instalada
#   ./auditoria.sh limpar     apaga as imagens (os dados em data/ ficam)
#   ./auditoria.sh desinstalar  apaga tudo o que o Docker baixou e montou; fica só esta pasta
#
# Porta: AUDITORIA_PORTA=9090 ./auditoria.sh   (padrão 8080)
set -euo pipefail

RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
COMPOSE_FILE="$RAIZ/docker/docker-compose.yml"
# Imagens que o Docker baixa para montar o sistema (FROM dos Dockerfiles em docker/).
IMAGENS_BASE=(node:22-bookworm node:22-bookworm-slim nginx:1.29-alpine)
export AUDITORIA_PORTA="${AUDITORIA_PORTA:-8080}"
export AUDITORIA_UID="$(id -u)" AUDITORIA_GID="$(id -g)"
LINK="http://localhost:${AUDITORIA_PORTA}"
# Repositório e ramo de onde vêm as atualizações.
REPO_URL="${AUDITORIA_REPO:-https://github.com/kessleru/Auditor.git}"
RAMO="${AUDITORIA_RAMO:-main}"

if [ -t 1 ]; then
  VERDE=$'\e[32m' AMARELO=$'\e[33m' VERMELHO=$'\e[31m' NEGRITO=$'\e[1m' FIM=$'\e[0m'
else
  VERDE='' AMARELO='' VERMELHO='' NEGRITO='' FIM=''
fi
info() { printf '%s==>%s %s\n' "$VERDE" "$FIM" "$*"; }
aviso() { printf '%s!!%s %s\n' "$AMARELO" "$FIM" "$*" >&2; }
erro() { printf '%sErro:%s %s\n' "$VERMELHO" "$FIM" "$*" >&2; exit 1; }

versao_codigo() { git -C "$RAIZ" log -1 --format='%h de %cd' --date=format-local:'%d/%m/%Y às %H:%M' 2>/dev/null || true; }
versao_imagem() {
  docker image inspect auditoria-rf-web:local --format '{{index .Config.Labels "auditoria.versao"}}' 2>/dev/null || true
}
# Tela local para o navegador que grava as tarefas-alvo (ADR 0027). Só DISPLAY local (":0"),
# nunca um repassado por SSH; sem tela, o sistema sobe igual e a contagem fica à mão.
tela_local() {
  case "${DISPLAY:-}" in
    :[0-9]*) [ -S "/tmp/.X11-unix/X${DISPLAY#:}" ] || [ -S "/tmp/.X11-unix/X$(echo "${DISPLAY#:}" | cut -d. -f1)" ] ;;
    *) return 1 ;;
  esac
}

dc() {
  # Versão do código na hora do build, para o rodapé da plataforma.
  AUDITORIA_VERSAO="$(versao_codigo)"
  export AUDITORIA_VERSAO
  local arquivos=(-f "$COMPOSE_FILE")
  if tela_local; then
    AUDITORIA_DISPLAY="$DISPLAY"
    AUDITORIA_XAUTHORITY="${XAUTHORITY:-$HOME/.Xauthority}"
    [ -f "$AUDITORIA_XAUTHORITY" ] || AUDITORIA_XAUTHORITY=/dev/null
    export AUDITORIA_DISPLAY AUDITORIA_XAUTHORITY
    arquivos+=(-f "$RAIZ/docker/docker-compose.tela.yml")
  fi
  docker compose "${arquivos[@]}" "$@"
}

# Para tudo: remove os contêineres e a rede (nada fica rodando nem volta sozinho ao ligar o
# computador) e devolve a permissão de tela. Ficam só as imagens montadas e os dados em data/.
parar() {
  dc down --remove-orphans
  if tela_local && command -v xhost >/dev/null 2>&1; then
    xhost "-SI:localuser:$(id -un)" >/dev/null 2>&1 || true
  fi
  info "Parado: nada do sistema está rodando. Os dados continuam em $RAIZ/data."
}

# Tira da máquina tudo o que o sistema pôs fora desta pasta: contêineres, rede, as imagens do
# sistema, as imagens-base baixadas para montá-las e o cache de montagem do Docker. A pasta (com
# data/ e .env) fica; o próximo ./auditoria.sh monta tudo de novo (precisa de internet).
desinstalar() {
  aviso "Isto apaga do Docker:"
  printf '   - os contêineres e as imagens do sistema (auditoria-rf-api, auditoria-rf-web)\n' >&2
  printf '   - as imagens-base baixadas para montá-las: %s\n' "${IMAGENS_BASE[*]}" >&2
  printf '   - o cache de montagem do Docker (é compartilhado: outros projetos com Docker\n' >&2
  printf '     também perdem o cache e só montam mais devagar na próxima vez)\n' >&2
  printf 'Seus dados em %s/data e o .env ficam.\n' "$RAIZ" >&2
  read -rp "Desinstalar? [s/N] " resp
  case "${resp:-n}" in [sS]*) ;; *) info "Nada mudou."; return 0 ;; esac
  parar
  dc down --rmi local --remove-orphans >/dev/null 2>&1 || true
  docker image rm auditoria-rf-api:local auditoria-rf-web:local >/dev/null 2>&1 || true
  # Uma imagem-base em uso por outro contêiner seu não sai (o Docker recusa), e tudo bem.
  docker image rm "${IMAGENS_BASE[@]}" >/dev/null 2>&1 || true
  docker image prune -f >/dev/null 2>&1 || true
  docker builder prune -af >/dev/null 2>&1 || true
  info "Desinstalado. Na máquina ficou só esta pasta ($RAIZ)."
  info "Para usar de novo: ./auditoria.sh (monta tudo outra vez, com internet)."
}

# Libera a tela só para programas do seu usuário (o contêiner roda com ele). Vale até sair da sessão.
liberar_tela() {
  tela_local || return 0
  if command -v xhost >/dev/null 2>&1; then
    xhost "+SI:localuser:$(id -un)" >/dev/null 2>&1 || true
  fi
}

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

# ---------------------------------------------------------------- atualização (git)

g() { git -C "$RAIZ" "$@"; }
eh_clone() { [ -d "$RAIZ/.git" ] && command -v git >/dev/null 2>&1; }

versao() {
  if eh_clone; then
    g log -1 --date=format-local:'%d/%m/%Y às %H:%M' --format='Versão %h, de %cd: %s'
  else
    echo "Versão desconhecida (pasta baixada em zip, sem o histórico do Git)."
  fi
}

ajuda_login() {
  aviso "Não consegui baixar do GitHub. O repositório é privado: entre uma vez com
  sudo apt install gh      # instala a ferramenta oficial do GitHub
  gh auth login            # entra na sua conta (escolha GitHub.com e HTTPS)
  gh auth setup-git        # deixa o git usar esse login
e rode ./auditoria.sh atualizar de novo."
}

# Pasta baixada em zip: vira um clone do Git no mesmo lugar. data/ e .env não estão no
# repositório (.gitignore), então ficam como estão.
virar_clone() {
  command -v git >/dev/null 2>&1 || erro "Falta o git. Instale com: sudo apt install git"
  # Trava: só liga ao repositório a pasta do auditor (nunca a pasta pessoal ou outra qualquer).
  if [ "$RAIZ" = "$HOME" ] || [ "$RAIZ" = "/" ] || [ ! -f "$RAIZ/docker/docker-compose.yml" ] \
    || [ ! -d "$RAIZ/apps/api" ] || ! grep -q '"name": "auditoria-rf"' "$RAIZ/package.json" 2>/dev/null; then
    erro "$RAIZ não parece a pasta do auditor (falta docker/, apps/ ou package.json). Coloque o auditoria.sh dentro da pasta do auditor e rode de lá."
  fi
  info "Esta pasta veio de um zip. Vou ligá-la ao repositório para as próximas atualizações."
  g init -q
  g remote add origin "$REPO_URL" 2>/dev/null || g remote set-url origin "$REPO_URL"
  g fetch -q origin "$RAMO" || { rm -rf "$RAIZ/.git"; ajuda_login; exit 1; }
  # -f: os arquivos do zip são trocados pelos do repositório (é a atualização).
  g checkout -q -f -B "$RAMO" --track "origin/$RAMO"
}

# Versão do motor (axe-core e Playwright) num commit: a regra 3.x proíbe trocá-la durante o
# período de coleta, então a atualização para e pergunta antes.
versoes_motor() {
  g show "$1:apps/api/package.json" 2>/dev/null | grep -E '"(axe-core|@axe-core/playwright|playwright)"' | tr -d ' ,'
}

# Na subida: avisa (sem travar) se há versão nova. Sem internet ou sem login, fica quieto.
checar_atualizacao() {
  eh_clone || return 0
  GIT_TERMINAL_PROMPT=0 timeout 8 git -C "$RAIZ" fetch -q origin "$RAMO" >/dev/null 2>&1 || return 0
  local novas
  novas="$(g rev-list --count "HEAD..origin/$RAMO" 2>/dev/null || echo 0)"
  if [ "$novas" -gt 0 ]; then
    aviso "Há uma versão nova ($novas mudança(s)). Para instalar: ./auditoria.sh atualizar"
  fi
}

atualizar() {
  checar_docker
  if ! eh_clone; then
    virar_clone
  else
    [ -z "$(g status --porcelain --untracked-files=no)" ] || erro "Há arquivos do sistema alterados nesta pasta:
$(g status --short --untracked-files=no)
Desfaça com: git -C \"$RAIZ\" checkout -- .   (descarta essas alterações)"
    info "Procurando versão nova..."
    g fetch -q origin "$RAMO" || { ajuda_login; exit 1; }
    local novas
    novas="$(g rev-list --count "HEAD..origin/$RAMO")"
    if [ "$novas" -eq 0 ]; then
      # O código pode já estar novo (ex.: git pull à mão) com o sistema ainda rodando o antigo.
      if [ -n "$(versao_imagem)" ] && [ "$(versao_imagem)" = "$(versao_codigo)" ]; then
        info "Já está na versão mais nova. $(versao)"
        return 0
      fi
      info "O código já é o mais novo, mas o sistema em uso é de antes. Montando de novo..."
    else
      info "$novas mudança(s) nova(s):"
      g log --format='   - %s' "HEAD..origin/$RAMO" | head -n 20
    fi

    if [ "$novas" -gt 0 ] && [ "$(versoes_motor HEAD)" != "$(versoes_motor "origin/$RAMO")" ]; then
      aviso "ATENÇÃO: esta atualização troca a versão do motor de auditoria (axe-core/Playwright):"
      diff <(versoes_motor HEAD) <(versoes_motor "origin/$RAMO") | grep '^[<>]' | sed 's/^</   antes:/; s/^>/   depois:/' >&2 || true
      aviso "Durante o período de coleta isso não pode acontecer (coletas deixam de ser comparáveis)."
      read -rp "Atualizar mesmo assim? [s/N] " resp
      case "${resp:-n}" in [sS]*) ;; *) info "Nada mudou."; return 0 ;; esac
    fi

    # Backup antes: a versão nova pode trazer migrations do banco.
    if docker image inspect auditoria-rf-api:local >/dev/null 2>&1 && [ -f "$RAIZ/data/auditoria.sqlite" ]; then
      info "Backup do banco e dos snapshots antes de atualizar..."
      dc run --rm --no-deps -T api node apps/api/dist/cli/backup.js --out /app/data/backups
    fi
    [ "$novas" -eq 0 ] || g merge -q --ff-only "origin/$RAMO"
  fi

  preparar
  liberar_tela
  info "Montando a versão nova (só as partes que mudaram)..."
  # --pull consulta o Docker Hub por imagens-base novas; sem acesso a ele (rede lenta, IPv6 sem
  # rota), monta com as que já estão na máquina.
  if ! dc build --pull; then
    aviso "Não consegui falar com o Docker Hub. Montando com as imagens-base que já estão aqui..."
    dc build || erro "A montagem falhou. Confira a internet e rode ./auditoria.sh atualizar de novo."
  fi
  dc up -d
  esperar_pronto
  # Camadas da imagem antiga, que ninguém mais usa (as imagens em uso e os dados ficam).
  docker image prune -f >/dev/null 2>&1 || true
  info "Atualizado. $(versao)"
  printf '%sAbra:%s %s\n' "$NEGRITO" "$FIM" "$LINK"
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
  liberar_tela
  dc up -d
  esperar_pronto
  checar_atualizacao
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
  parar | down | stop) checar_docker; parar ;;
  auditor) checar_docker; dc ps --status running api | grep -q api || erro "Suba primeiro: ./auditoria.sh"; criar_auditor ;;
  logs) checar_docker; dc logs -f --tail 100 ;;
  status) checar_docker; dc ps; curl -fsS "$LINK/api/v1/health" >/dev/null 2>&1 && info "No ar em $LINK" || aviso "Fora do ar." ;;
  backup) checar_docker; mkdir -p "$RAIZ/data/backups"
    dc exec -T api node apps/api/dist/cli/backup.js --out /app/data/backups
    info "Backups em $RAIZ/data/backups (copie para fora desta máquina)." ;;
  atualizar) atualizar ;;
  versao | versão | --version) versao ;;
  desinstalar | uninstall) checar_docker; desinstalar ;;
  limpar) checar_docker; dc down --rmi local; info "Imagens removidas. Os dados continuam em $RAIZ/data." ;;
  -h | --help | ajuda) sed -n '2,15p' "$0" | sed 's/^# \{0,1\}//' ;;
  *) erro "Comando desconhecido: $1 (veja ./auditoria.sh ajuda)" ;;
esac
