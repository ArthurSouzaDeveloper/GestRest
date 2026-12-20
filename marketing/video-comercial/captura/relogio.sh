#!/bin/sh
# Põe Postgres e backend no "relógio da gravação" (sábado 05/12/2026, 20:40 em SP),
# com libfaketime em deslocamento relativo, para horários de pedido, auditoria e
# timers da cozinha ficarem coerentes com a tela. Uso: ./relogio.sh
DIR=$(cd "$(dirname "$0")" && pwd)
TARGET=$(date -d '2026-12-05 23:40:30 UTC' +%s)
OFF=$((TARGET - $(date +%s)))
LIB=/usr/lib/x86_64-linux-gnu/faketime/libfaketime.so.1
pkill -f ts-node-dev
su postgres -c "/usr/lib/postgresql/16/bin/pg_ctl -D /tmp/pgdata stop -m fast" >/dev/null
su postgres -c "LD_PRELOAD=$LIB FAKETIME=+${OFF}s /usr/lib/postgresql/16/bin/pg_ctl -D /tmp/pgdata -o '-k /tmp/pg -p 5432' -l /tmp/pgdata/pg.log start" >/dev/null
sleep 2
cd "$DIR/../../../backend" && LD_PRELOAD=$LIB FAKETIME=+${OFF}s TZ=UTC nohup npx ts-node-dev --transpile-only src/server.ts > /tmp/be.log 2>&1 &
sleep 15
psql -h /tmp/pg -U gestrest gestrest -tAc "select now()"
