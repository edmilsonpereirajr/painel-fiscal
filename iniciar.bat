@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Painel Fiscal
where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo O Node.js nao foi encontrado.
  echo Instale em https://nodejs.org ^(versao LTS^), feche esta janela e abra o iniciar.bat de novo.
  echo.
  pause
  exit /b 1
)
echo Iniciando o Painel Fiscal. Na primeira vez isso demora, porque baixa as calculadoras oficiais.
echo.
node scripts\cli.js start
echo.
echo O painel foi encerrado. Se apareceu algum erro acima, copie o texto e mande para quem te ajuda.
pause
