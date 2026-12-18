#!/bin/sh
# Volta o banco local para o ponto logo antes da captura (pedidos em andamento recentes).
pg_restore -h /tmp/pg -U gestrest -d gestrest --clean --if-exists /tmp/demo.dump 2>/dev/null
psql -h /tmp/pg -U gestrest gestrest -q <<'SQL'
update orders set "createdAt"=timestamp '2026-12-05 23:30' + (number-91)*interval '2 min', "openedAt"=timestamp '2026-12-05 23:30' + (number-91)*interval '2 min', "acceptedAt"=timestamp '2026-12-05 23:31' + (number-91)*interval '2 min', "estimatedReadyAt"=timestamp '2026-12-06 00:00' + (number-91)*interval '2 min' where status='IN_PRODUCTION';
update orders set "createdAt"=timestamp '2026-12-05 23:20' + (number-97)*interval '4 min', "openedAt"=timestamp '2026-12-05 23:20' + (number-97)*interval '4 min', "acceptedAt"=timestamp '2026-12-05 23:21' + (number-97)*interval '4 min', "estimatedReadyAt"=timestamp '2026-12-05 23:50', "readyAt"=timestamp '2026-12-05 23:36' + (number-97)*interval '4 min' where status='READY_FOR_PAYMENT';
update order_items i set "createdAt"=o."createdAt", "startedAt"=o."createdAt"+interval '1 min' from orders o where o.id=i."orderId" and o.status<>'PAID';
-- tempos de preparo realistas nos pedidos já concluídos (o "Preparo médio" do painel sai daqui)
update order_items set "startedAt"="createdAt"+interval '1 min', "finishedAt"="createdAt"+interval '1 min'+(10+floor(random()*12))*interval '1 min' where "orderId" in (select id from orders where status='PAID');
SQL
