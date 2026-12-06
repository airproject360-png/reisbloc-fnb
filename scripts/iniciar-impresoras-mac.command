#!/bin/bash
cd "$(dirname "$0")/.." || exit 1
echo "============================================================"
echo "  REISBLOC F&B - PUENTE SILENCIOSO DE IMPRESORAS (macOS)"
echo "  Ventas: 80mm  |  Comandas: 57/58mm"
echo "============================================================"
node scripts/print-bridge.mjs
