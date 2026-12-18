@echo off
rem Auditoria RF no Windows: roda o auditoria.ps1 liberando scripts so nesta chamada.
rem Uso: auditoria.cmd [comando]   (veja: auditoria.cmd ajuda)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0auditoria.ps1" %*
rem Aberto com dois cliques (sem comando): segura a janela para ler o link.
if "%~1"=="" pause
