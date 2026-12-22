@echo off
rem Lance le site Mains et Visage, puis OBS avec l'acces camera pour les sources navigateur.
setlocal
title Mains et Visage
if not exist "%~dp0Fichiers\serveur.py" (
  echo Il manque des fichiers. Extrais tout le dossier du .zip, puis relance.
  pause
  exit /b 1
)
call "%~dp0Fichiers\demarrer_site.bat"
if errorlevel 1 (
  echo Python 3 n'est pas installe sur ce PC.
  echo Installe-le depuis https://www.python.org/downloads/
  echo Coche "Add python.exe to PATH" pendant l'installation, puis relance ce fichier.
  pause
  exit /b 1
)

tasklist /fi "imagename eq obs64.exe" 2>nul | find /i "obs64.exe" >nul
if not errorlevel 1 (
  echo OBS est deja ouvert. Ferme-le puis relance ce fichier : sinon la camera ne marchera pas.
  pause
  exit /b 1
)

set "OBS="
call :registre 64
if not defined OBS call :registre 32
if not defined OBS call :essai "%ProgramFiles%\obs-studio"
if not defined OBS call :essai "%ProgramFiles(x86)%\Steam\steamapps\common\OBS Studio"
if not defined OBS (
  echo OBS est introuvable. Installe-le depuis https://obsproject.com puis relance ce fichier.
  pause
  exit /b 1
)
rem deux secondes pour que le site soit pret avant OBS
ping -n 3 127.0.0.1 >nul
cd /d "%OBS%\bin\64bit"
start "" obs64.exe --enable-media-stream
exit /b 0

:registre
set "LIGNE="
for /f "delims=" %%a in ('reg query "HKLM\SOFTWARE\OBS Studio" /ve /reg:%1 2^>nul ^| find "REG_SZ"') do set "LIGNE=%%a"
if not defined LIGNE exit /b
call :essai "%LIGNE:*REG_SZ    =%"
exit /b

:essai
if exist "%~1\bin\64bit\obs64.exe" set "OBS=%~1"
exit /b
