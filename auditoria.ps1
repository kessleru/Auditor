# Auditoria RF no Windows (Docker Desktop + WSL2): o mesmo que o auditoria.sh faz no Linux.
# Rode pelo auditoria.cmd (ele libera a execução de scripts só para esta chamada):
#
#   .\auditoria.cmd              sobe (monta as imagens na 1ª vez) e abre o navegador
#   .\auditoria.cmd parar        para e remove os contêineres (nada fica rodando; dados em data\)
#   .\auditoria.cmd auditor      cria a conta de auditor (pede e-mail, nome e senha)
#   .\auditoria.cmd logs         acompanha os logs (Ctrl+C sai)
#   .\auditoria.cmd status       mostra se está rodando
#   .\auditoria.cmd backup       copia banco e snapshots para data\backups\<data>
#   .\auditoria.cmd atualizar    baixa a versão nova (só o que mudou), faz backup e sobe de novo
#   .\auditoria.cmd versao       mostra a versão instalada
#   .\auditoria.cmd limpar       apaga as imagens (os dados em data\ ficam)
#   .\auditoria.cmd desinstalar  apaga tudo o que o Docker baixou e montou; fica só esta pasta
#
# Porta: $env:AUDITORIA_PORTA = 9090 antes de rodar (padrão 8080).
# Feito para o Windows PowerShell 5.1 (o que já vem no Windows): sem ??, sem && entre comandos.
param([string]$Comando = 'subir')

$ErrorActionPreference = 'Continue'
# Acentos certos na saída do git e do docker.
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$OutputEncoding = [Text.Encoding]::UTF8

$RAIZ = $PSScriptRoot
$COMPOSE_FILE = Join-Path $RAIZ 'docker\docker-compose.yml'
# Imagens que o Docker baixa para montar o sistema (FROM dos Dockerfiles em docker\).
$IMAGENS_BASE = @('node:22-bookworm', 'node:22-bookworm-slim', 'nginx:1.29-alpine')
if (-not $env:AUDITORIA_PORTA) { $env:AUDITORIA_PORTA = '8080' }
# No Windows o Docker Desktop cuida das permissões de data\: o contêiner roda como 1000:1000.
$env:AUDITORIA_UID = '1000'
$env:AUDITORIA_GID = '1000'
$LINK = "http://localhost:$($env:AUDITORIA_PORTA)"
$REPO_URL = if ($env:AUDITORIA_REPO) { $env:AUDITORIA_REPO } else { 'https://github.com/kessleru/Auditor.git' }
$RAMO = if ($env:AUDITORIA_RAMO) { $env:AUDITORIA_RAMO } else { 'main' }

function Info($msg) { Write-Host '==> ' -ForegroundColor Green -NoNewline; Write-Host $msg }
function Aviso($msg) { Write-Host '!! ' -ForegroundColor Yellow -NoNewline; Write-Host $msg }
function Erro($msg) { Write-Host 'Erro: ' -ForegroundColor Red -NoNewline; Write-Host $msg; exit 1 }
function Sim($pergunta, $padrao) {
  $r = Read-Host $pergunta
  if (-not $r) { $r = $padrao }
  return $r -match '^[sS]'
}

function Tem($programa) { [bool](Get-Command $programa -ErrorAction SilentlyContinue) }
function G { & git -C $RAIZ @args }
function VersaoCodigo {
  if (-not (Tem git)) { return '' }
  $v = G log -1 --format='%h de %cd' --date=format-local:'%d/%m/%Y às %H:%M' 2>$null
  if ($LASTEXITCODE -eq 0) { return "$v" } else { return '' }
}
function VersaoImagem {
  # Sem aspas duplas no argumento: o PowerShell 5.1 as perde ao chamar programas.
  $json = docker image inspect auditoria-rf-web:local --format '{{json .Config.Labels}}' 2>$null
  if ($LASTEXITCODE -ne 0 -or -not $json) { return '' }
  $labels = ($json -join '') | ConvertFrom-Json
  if ($labels -and $labels.'auditoria.versao') { return $labels.'auditoria.versao' } else { return '' }
}

# docker compose com a versão do código na hora do build (rodapé da plataforma). Sem o arquivo
# de tela do Linux: no Windows a gravação das tarefas-alvo não abre janela e a contagem fica à mão.
function DC {
  $env:AUDITORIA_VERSAO = VersaoCodigo
  & docker compose -f $COMPOSE_FILE @args
}

function Pronto {
  try {
    $r = Invoke-WebRequest -Uri "$LINK/api/v1/health" -UseBasicParsing -TimeoutSec 3
    return $r.StatusCode -eq 200
  } catch { return $false }
}

function ChecarDocker {
  if (-not (Tem docker)) {
    Erro "Docker não instalado. Instale o Docker Desktop (https://www.docker.com/products/docker-desktop/), abra uma vez e rode de novo."
  }
  docker info *> $null
  if ($LASTEXITCODE -ne 0) {
    Aviso 'O Docker Desktop está parado; iniciando (costuma levar um minuto)...'
    $exe = Join-Path $env:ProgramFiles 'Docker\Docker\Docker Desktop.exe'
    if (Test-Path $exe) { Start-Process $exe | Out-Null }
    $ok = $false
    for ($i = 0; $i -lt 60; $i++) {
      Start-Sleep -Seconds 3
      docker info *> $null
      if ($LASTEXITCODE -eq 0) { $ok = $true; break }
    }
    if (-not $ok) { Erro 'O Docker Desktop não respondeu em 3 minutos. Abra-o, espere ficar "Engine running" e rode de novo.' }
  }
  docker compose version *> $null
  if ($LASTEXITCODE -ne 0) { Erro 'Falta o docker compose. Atualize o Docker Desktop.' }
}

function Preparar {
  # .env fora do repositório: na 1ª vez nasce do .env.example.
  if (-not (Test-Path (Join-Path $RAIZ '.env'))) {
    Copy-Item (Join-Path $RAIZ '.env.example') (Join-Path $RAIZ '.env')
    Info 'Criei o .env a partir do .env.example.'
  }
  New-Item -ItemType Directory -Force -Path (Join-Path $RAIZ 'data\snapshots') | Out-Null
}

function EsperarPronto {
  Info 'Aguardando a aplicação responder...'
  for ($i = 0; $i -lt 90; $i++) {
    if (Pronto) { return }
    Start-Sleep -Seconds 2
  }
  Aviso 'A aplicação não respondeu em 3 minutos. Últimos logs:'
  DC logs --tail 40
  exit 1
}

function TemAuditor {
  # Sem aspas duplas (o PowerShell 5.1 as perde ao chamar programas): o SQL vai entre crases.
  $js = 'const D=require(''better-sqlite3'');const db=new D(process.env.DATABASE_PATH,{readonly:true});' +
    'const r=db.prepare(`SELECT count(*) n FROM users WHERE email <> ''demonstracao@auditoria-rf.invalid''`).get();' +
    'process.exit(r.n>0?0:1);'
  DC exec -T api node -e $js *> $null
  return $LASTEXITCODE -eq 0
}

function CriarAuditor {
  $email = Read-Host 'E-mail do auditor'
  $nome = Read-Host 'Nome exibido'
  if (-not $email -or -not $nome) { Erro 'E-mail e nome são obrigatórios.' }
  # -it: a senha é pedida no terminal, sem aparecer na tela.
  DC exec -it api node apps/api/dist/cli/create-auditor.js --email $email --name $nome
}

# Para tudo: remove os contêineres e a rede (nada fica rodando nem volta sozinho ao ligar o
# computador). Ficam só as imagens montadas e os dados em data\.
function Parar {
  DC down --remove-orphans
  Info "Parado: nada do sistema está rodando. Os dados continuam em $RAIZ\data."
}

function Desinstalar {
  Aviso 'Isto apaga do Docker:'
  Write-Host '   - os contêineres e as imagens do sistema (auditoria-rf-api, auditoria-rf-web)'
  Write-Host "   - as imagens-base baixadas para montá-las: $($IMAGENS_BASE -join ' ')"
  Write-Host '   - o cache de montagem do Docker (é compartilhado: outros projetos com Docker'
  Write-Host '     também perdem o cache e só montam mais devagar na próxima vez)'
  Write-Host "Seus dados em $RAIZ\data e o .env ficam."
  if (-not (Sim 'Desinstalar? [s/N]' 'n')) { Info 'Nada mudou.'; return }
  Parar
  DC down --rmi local --remove-orphans *> $null
  docker image rm auditoria-rf-api:local auditoria-rf-web:local *> $null
  # Uma imagem-base em uso por outro contêiner seu não sai (o Docker recusa), e tudo bem.
  docker image rm @IMAGENS_BASE *> $null
  docker image prune -f *> $null
  docker builder prune -af *> $null
  Info "Desinstalado. Na máquina ficou só esta pasta ($RAIZ)."
  Info 'Para usar de novo: .\auditoria.cmd (monta tudo outra vez, com internet).'
  Info 'O Docker Desktop e o WSL continuam instalados; tire-os em Configurações > Aplicativos, se quiser.'
}

# ---------------------------------------------------------------- atualização (git)

function EhClone { (Test-Path (Join-Path $RAIZ '.git')) -and (Tem git) }

function Versao {
  if (EhClone) {
    G log -1 --date=format-local:'%d/%m/%Y às %H:%M' --format='Versão %h, de %cd: %s'
  } else {
    'Versão desconhecida (pasta sem o histórico do Git).'
  }
}

function AjudaLogin {
  Aviso @'
Não consegui baixar do GitHub. O repositório é privado: entre uma vez com
  winget install GitHub.cli   (instala a ferramenta oficial do GitHub; feche e abra o terminal)
  gh auth login               (entra na sua conta: escolha GitHub.com e HTTPS)
  gh auth setup-git           (deixa o git usar esse login)
e rode .\auditoria.cmd atualizar de novo.
'@
}

# Pasta copiada sem o .git (zip, Drive): vira um clone do Git no mesmo lugar. data\ e .env não
# estão no repositório (.gitignore), então ficam como estão.
function VirarClone {
  if (-not (Tem git)) { Erro 'Falta o git. Instale com: winget install Git.Git (depois feche e abra o terminal).' }
  $pkg = Join-Path $RAIZ 'package.json'
  if (-not (Test-Path $COMPOSE_FILE) -or -not (Test-Path (Join-Path $RAIZ 'apps\api')) -or
    -not (Test-Path $pkg) -or -not (Select-String -Path $pkg -SimpleMatch '"name": "auditoria-rf"' -Quiet)) {
    Erro "$RAIZ não parece a pasta do auditor (falta docker\, apps\ ou package.json)."
  }
  Info 'Esta pasta não tem o histórico do Git. Vou ligá-la ao repositório para as próximas atualizações.'
  G init -q
  G remote add origin $REPO_URL 2>$null
  if ($LASTEXITCODE -ne 0) { G remote set-url origin $REPO_URL }
  G fetch -q origin $RAMO
  if ($LASTEXITCODE -ne 0) { Remove-Item -Recurse -Force (Join-Path $RAIZ '.git'); AjudaLogin; exit 1 }
  # -f: os arquivos da cópia são trocados pelos do repositório (é a atualização).
  G checkout -q -f -B $RAMO --track "origin/$RAMO"
}

# Versão do motor (axe-core e Playwright) num commit: a regra 3.x proíbe trocá-la durante o
# período de coleta, então a atualização para e pergunta antes.
function VersoesMotor($ref) {
  $txt = G show "${ref}:apps/api/package.json" 2>$null
  ($txt | Select-String '"(axe-core|@axe-core/playwright|playwright)"' | ForEach-Object { $_.Line.Trim().TrimEnd(',') }) -join "`n"
}

function Novas {
  $n = G rev-list --count "HEAD..origin/$RAMO" 2>$null
  if ($LASTEXITCODE -eq 0) { return [int]"$n" } else { return 0 }
}

# Na subida: avisa (sem travar) se há versão nova. Sem internet ou sem login, fica quieto.
function ChecarAtualizacao {
  if (-not (EhClone)) { return }
  $env:GIT_TERMINAL_PROMPT = '0'; $env:GCM_INTERACTIVE = 'never'
  $job = Start-Job { param($r, $b) git -C $r fetch -q origin $b 2>$null } -ArgumentList $RAIZ, $RAMO
  if (Wait-Job $job -Timeout 8) {
    $n = Novas
    if ($n -gt 0) { Aviso "Há uma versão nova ($n mudança(s)). Para instalar: .\auditoria.cmd atualizar" }
  }
  Remove-Job $job -Force
  Remove-Item Env:GIT_TERMINAL_PROMPT, Env:GCM_INTERACTIVE
}

function Atualizar {
  ChecarDocker
  if (-not (EhClone)) {
    VirarClone
  } else {
    $alteradas = G status --porcelain --untracked-files=no
    if ($alteradas) {
      Erro ("Há arquivos do sistema alterados nesta pasta:`n" + ((G status --short --untracked-files=no) -join "`n") +
        "`nDesfaça com: git -C `"$RAIZ`" checkout -- .   (descarta essas alterações)")
    }
    Info 'Procurando versão nova...'
    G fetch -q origin $RAMO
    if ($LASTEXITCODE -ne 0) { AjudaLogin; exit 1 }
    $novas = Novas
    if ($novas -eq 0) {
      # O código pode já estar novo (ex.: git pull à mão) com o sistema ainda rodando o antigo.
      $img = VersaoImagem
      if ($img -and $img -eq (VersaoCodigo)) { Info "Já está na versão mais nova. $(Versao)"; return }
      Info 'O código já é o mais novo, mas o sistema em uso é de antes. Montando de novo...'
    } else {
      Info "$novas mudança(s) nova(s):"
      G log --format='   - %s' "HEAD..origin/$RAMO" | Select-Object -First 20
      $antes = VersoesMotor 'HEAD'
      $depois = VersoesMotor "origin/$RAMO"
      if ($antes -ne $depois) {
        Aviso 'ATENÇÃO: esta atualização troca a versão do motor de auditoria (axe-core/Playwright):'
        Write-Host "   antes:  $($antes -replace "`n", ' ')"
        Write-Host "   depois: $($depois -replace "`n", ' ')"
        Aviso 'Durante o período de coleta isso não pode acontecer (coletas deixam de ser comparáveis).'
        if (-not (Sim 'Atualizar mesmo assim? [s/N]' 'n')) { Info 'Nada mudou.'; return }
      }
      # Backup antes: a versão nova pode trazer migrations do banco.
      docker image inspect auditoria-rf-api:local *> $null
      if ($LASTEXITCODE -eq 0 -and (Test-Path (Join-Path $RAIZ 'data\auditoria.sqlite'))) {
        Info 'Backup do banco e dos snapshots antes de atualizar...'
        DC run --rm --no-deps -T api node apps/api/dist/cli/backup.js --out /app/data/backups
      }
      G merge -q --ff-only "origin/$RAMO"
      if ($LASTEXITCODE -ne 0) { Erro 'Não consegui aplicar a versão nova (git merge).' }
    }
  }
  Preparar
  Info 'Montando a versão nova (só as partes que mudaram)...'
  # --pull consulta o Docker Hub por imagens-base novas; sem acesso a ele, monta com as daqui.
  DC build --pull
  if ($LASTEXITCODE -ne 0) {
    Aviso 'Não consegui falar com o Docker Hub. Montando com as imagens-base que já estão aqui...'
    DC build
    if ($LASTEXITCODE -ne 0) { Erro 'A montagem falhou. Confira a internet e rode .\auditoria.cmd atualizar de novo.' }
  }
  DC up -d
  EsperarPronto
  # Camadas da imagem antiga, que ninguém mais usa (as imagens em uso e os dados ficam).
  docker image prune -f *> $null
  Info "Atualizado. $(Versao)"
  Write-Host "Abra: $LINK"
}

function Subir {
  ChecarDocker
  Preparar
  # Monta só na 1ª vez (ou com atualizar): o build consulta o Docker Hub, e o sistema tem de
  # subir sem internet depois de montado.
  docker image inspect auditoria-rf-api:local auditoria-rf-web:local *> $null
  if ($LASTEXITCODE -ne 0) {
    Info 'Primeira execução: montando as imagens (alguns minutos, só desta vez).'
    DC build
    if ($LASTEXITCODE -ne 0) { Erro 'A montagem falhou. Confira a internet e rode de novo.' }
  }
  DC up -d
  if ($LASTEXITCODE -ne 0) { Erro "Não consegui subir. Veja: .\auditoria.cmd logs" }
  EsperarPronto
  ChecarAtualizacao
  if (-not (TemAuditor)) {
    Aviso 'Ainda não há conta de auditor. A parte pública já funciona; para entrar, crie uma:'
    if (Sim 'Criar agora? [S/n]' 's') { CriarAuditor }
  }
  Write-Host ''
  Write-Host 'Pronto! ' -ForegroundColor Green -NoNewline; Write-Host "Abra: $LINK"
  Write-Host "Dados em: $RAIZ\data   |   Parar: .\auditoria.cmd parar"
  Write-Host ''
  Start-Process $LINK
}

switch ($Comando.ToLower()) {
  { $_ -in 'subir', 'up', 'start' } { Subir; break }
  { $_ -in 'parar', 'down', 'stop' } { ChecarDocker; Parar; break }
  'auditor' {
    ChecarDocker
    $rodando = DC ps --status running --services 2>$null
    if (-not ($rodando -contains 'api')) { Erro 'Suba primeiro: .\auditoria.cmd' }
    CriarAuditor; break
  }
  'logs' { ChecarDocker; DC logs -f --tail 100; break }
  'status' {
    ChecarDocker; DC ps
    if (Pronto) { Info "No ar em $LINK" } else { Aviso 'Fora do ar.' }
    break
  }
  'backup' {
    ChecarDocker
    New-Item -ItemType Directory -Force -Path (Join-Path $RAIZ 'data\backups') | Out-Null
    DC exec -T api node apps/api/dist/cli/backup.js --out /app/data/backups
    Info "Backups em $RAIZ\data\backups (copie para fora desta máquina)."
    break
  }
  'atualizar' { Atualizar; break }
  { $_ -in 'versao', 'versão' } { Versao; break }
  { $_ -in 'desinstalar', 'uninstall' } { ChecarDocker; Desinstalar; break }
  'limpar' { ChecarDocker; DC down --rmi local; Info "Imagens removidas. Os dados continuam em $RAIZ\data."; break }
  'ajuda' {
    Get-Content $PSCommandPath -Encoding UTF8 | Select-Object -First 15 | ForEach-Object { $_ -replace '^# ?', '' }
    break
  }
  default { Erro "Comando desconhecido: $Comando (veja .\auditoria.cmd ajuda)" }
}
