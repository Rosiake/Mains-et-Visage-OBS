@echo off
rem Trouve Python 3 et lance le petit serveur du site, sans fenetre.
rem Code de retour 1 = Python introuvable.
setlocal
set "SRV=%~dp0serveur.py"
set "TEST=import sys; sys.exit(sys.version_info[0] != 3)"

py -3 -c "%TEST%" >nul 2>&1
if not errorlevel 1 (
  start "" pyw -3 "%SRV%"
  exit /b 0
)
python -c "%TEST%" >nul 2>&1
if not errorlevel 1 (
  start "" pythonw "%SRV%"
  exit /b 0
)
exit /b 1
