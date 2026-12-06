@echo off
REM Lanza Chrome o Edge con --kiosk-printing (impresion silenciosa sin ventana)
REM Si usas dos impresoras sin el Puente Local, ejecuta este script con un perfil por impresora.

set POS_URL=https://localito.reisbloc.com/pos

if exist "C:\Program Files\Google\Chrome\Application\chrome.exe" (
  start "" "C:\Program Files\Google\Chrome\Application\chrome.exe" --kiosk-printing --app="%POS_URL%" --user-data-dir="%LOCALAPPDATA%\ReisblocPOS-80mm"
  exit /b 0
)

if exist "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe" (
  start "" "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe" --kiosk-printing --app="%POS_URL%" --user-data-dir="%LOCALAPPDATA%\ReisblocPOS-80mm"
  exit /b 0
)

echo No se encontro Chrome ni Edge en rutas estandar.
pause
