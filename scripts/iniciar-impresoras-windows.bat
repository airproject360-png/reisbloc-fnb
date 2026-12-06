@echo off
title Reisbloc F&B - Puente de Impresion Silenciosa (80mm + 57mm)
echo ============================================================
echo   REISBLOC F&B - PUENTE SILENCIOSO DE IMPRESORAS
echo   Ventas: 80mm  ^|  Comandas: 57/58mm
echo ============================================================
echo.
cd /d "%~dp0.."
node scripts\print-bridge.mjs
pause
