-- Tira da aba "Sugestão da Casa e Monte Seu Pastel" os pastéis simples avulsos (Atum,
-- Brócolis, Calabresa...). O sabor continua no "Monte o Seu Pastel". Acerta também o preço
-- deles para o cardápio R/2027, caso alguém reative pelo painel.
\pset pager off
CREATE TEMP TABLE simples(nome text, preco numeric(10,2));
INSERT INTO simples VALUES
('Salmão',29.00),('Linguiça',15.00),('Atum',16.50),('Pepperoni',15.50),('Brócolis',14.50),
('Costela',17.00),('Calabresa',15.00),('Carne',15.00),('Carne Seca',17.00),('Camarão',20.00),
('Frango',15.00),('Lombo',15.00),('Picanha',19.50),('Palmito',15.00),('Peito de Peru',15.00),
('Pernil',15.00),('Pizza',15.00),('Presunto',14.50),('Mussarela',15.00),('Salame',15.00),
('Salsicha',14.50),('Escarola',14.50);

\echo '===== PASTEIS SIMPLES AVULSOS NA ABA (antes) ====='
SELECT c.name AS categoria, p.name AS produto, p.price AS preco, p.available AS a_venda
FROM products p
JOIN categories c ON c.id = p."categoryId"
JOIN restaurants r ON r.id = p."restaurantId" AND r.slug = 'rei-do-suco'
JOIN simples s ON lower(s.nome) = lower(trim(p.name))
WHERE p."deletedAt" IS NULL AND NOT p."isCustom"
  AND (c.name ILIKE '%sugest%' OR c.name ILIKE '%pastéis salgados%')
ORDER BY 2;

BEGIN;
UPDATE products p SET available = false, price = s.preco
FROM categories c, restaurants r, simples s
WHERE c.id = p."categoryId" AND r.id = p."restaurantId" AND r.slug = 'rei-do-suco'
  AND lower(s.nome) = lower(trim(p.name))
  AND p."deletedAt" IS NULL AND NOT p."isCustom"
  AND (c.name ILIKE '%sugest%' OR c.name ILIKE '%pastéis salgados%')
  AND (p.available OR p.price <> s.preco);
COMMIT;
\echo 'Pronto: nenhum pastel simples avulso fica a venda na aba.'
