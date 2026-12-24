@echo off
title E-MAN PROD Gestion - serveur local
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js n'est pas installe : https://nodejs.org
  pause
  exit /b 1
)
set MANQUE=
if not exist "node_modules\@electric-sql\pglite\package.json" set MANQUE=1
if not exist "node_modules\read-excel-file\package.json" set MANQUE=1
if not exist "node_modules\@fontsource-variable\inter\package.json" set MANQUE=1
if defined MANQUE (
  echo Installation des dependances, une seule fois...
  call npm install --no-audit --no-fund
)
echo Demarrage... Gardez cette fenetre ouverte. Ctrl+C pour arreter.
call node scripts/build-si-besoin.mjs
if errorlevel 1 (
  echo La preparation a echoue : envoyez une photo de cette fenetre.
  pause
  exit /b 1
)
call npm start -- --open
pause
