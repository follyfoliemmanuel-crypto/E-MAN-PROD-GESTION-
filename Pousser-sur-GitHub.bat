@echo off
title E-MAN PROD Gestion - envoi sur GitHub
cd /d "%~dp0"
set "DEPOT=https://github.com/follyfoliemmanuel-crypto/E-MAN-PROD-GESTION-.git"
set "GIT_PAGER="
set "URL="
set "BRANCHE="
where git >nul 2>nul || goto pasgit
for /f "delims=" %%u in ('git remote get-url origin') do set "URL=%%u"
for /f "delims=" %%b in ('git branch --show-current') do set "BRANCHE=%%b"
if /i not "%URL%"=="%DEPOT%" goto mauvais
if /i not "%BRANCHE%"=="main" goto mauvais
echo Depot   : %URL%
echo Branche : %BRANCHE%
echo.
git fetch origin main || goto echec
git merge-base --is-ancestor origin/main HEAD || goto retard
git add -A || goto echec
git ls-files | findstr /r /x /c:"\.env" /c:"data/.*" /c:"node_modules/.*" >nul && goto secret
git diff --cached --quiet && goto pousser
git --no-pager diff --cached --shortstat
git commit -q -m "E-MAN PROD Gestion - mise a jour" || goto echec
:pousser
git push origin main || goto echec
echo.
echo ENVOI REUSSI. Dernier commit :
git --no-pager log -1 --oneline
goto fin
:pasgit
echo Git n'est pas installe sur ce PC : https://git-scm.com
goto fin
:mauvais
echo ARRET : ce dossier n'est pas relie au bon depot ou a la branche main.
echo Trouve : %URL% [%BRANCHE%]
goto fin
:retard
echo ARRET : GitHub contient des modifications absentes de ce PC. Rien n'a ete envoye.
goto fin
:secret
git reset -q
echo ARRET : un fichier prive allait etre envoye. Rien n'a ete envoye.
goto fin
:echec
echo.
echo L'ENVOI A ECHOUE. Envoyez une photo de cette fenetre.
:fin
echo.
pause
