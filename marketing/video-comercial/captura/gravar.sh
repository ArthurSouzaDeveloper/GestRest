#!/bin/sh
# Volta o banco para o ponto de partida, acerta o relógio e grava todas as telas.
# Uso: ./gravar.sh /tmp/shots
DIR=$(cd "$(dirname "$0")" && pwd)
OUT=${1:-/tmp/shots}
"$DIR/relogio.sh"
"$DIR/restaurar_demo.sh"
rm -rf "$OUT"; cd /tmp && node "$DIR/capturar.cjs" "$OUT"
