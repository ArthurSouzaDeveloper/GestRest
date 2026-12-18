-- Itens de um pedido com o preço que o sistema cobrou e o preço de hoje no cadastro.
-- Uso: psql -v num=3 -v dia="'2026-12-18'" -f pedido.sql
\pset pager off
SELECT o.number AS pedido, o."createdAt" AT TIME ZONE 'America/Sao_Paulo' AS feito_em,
       o."deliveryFee" AS taxa, o.status
FROM orders o JOIN restaurants r ON r.id = o."restaurantId" AND r.slug = 'rei-do-suco'
WHERE o.number = :num AND (o."createdAt" AT TIME ZONE 'America/Sao_Paulo')::date = :dia::date;

SELECT c.name AS categoria, p.name AS produto, p."isCustom" AS monte_o_seu, oi.quantity AS qtd,
       oi."unitPrice" AS cobrado_unit, p.price AS produto_hoje,
       string_agg(oia.name || ' ' || oia.price || ' (hoje ' || coalesce(a.price::text, '?') || ', ' || coalesce(a.kind::text, '?') || ')', ' | ') AS adicionais
FROM orders o
JOIN restaurants r ON r.id = o."restaurantId" AND r.slug = 'rei-do-suco'
JOIN order_items oi ON oi."orderId" = o.id
JOIN products p ON p.id = oi."productId"
JOIN categories c ON c.id = p."categoryId"
LEFT JOIN order_item_additionals oia ON oia."orderItemId" = oi.id
LEFT JOIN additionals a ON a.id = oia."additionalId"
WHERE o.number = :num AND (o."createdAt" AT TIME ZONE 'America/Sao_Paulo')::date = :dia::date
GROUP BY oi.id, c.name, p.name, p."isCustom", oi.quantity, oi."unitPrice", p.price
ORDER BY oi."createdAt";
