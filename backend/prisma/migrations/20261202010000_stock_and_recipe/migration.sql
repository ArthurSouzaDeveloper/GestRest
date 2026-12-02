-- Estoque com quantidade e ficha técnica. Tudo aditivo: nenhuma coluna existente muda de
-- tipo, nenhuma linha é alterada, e todo insumo/produto já cadastrado continua funcionando
-- exatamente como antes (unidade "un", saldo 0, sem custo e sem ficha).

-- Tipo de movimentação de estoque.
CREATE TYPE "StockMovementType" AS ENUM ('PURCHASE', 'CONSUMPTION', 'LOSS', 'RETURN', 'ADJUSTMENT');

-- Insumo: unidade, saldo, mínimo para alerta e custo da última entrada.
ALTER TABLE "ingredients" ADD COLUMN "unit" TEXT NOT NULL DEFAULT 'un';
ALTER TABLE "ingredients" ADD COLUMN "quantity" DECIMAL(12,3) NOT NULL DEFAULT 0;
ALTER TABLE "ingredients" ADD COLUMN "minQuantity" DECIMAL(12,3);
ALTER TABLE "ingredients" ADD COLUMN "cost" DECIMAL(12,4);

-- Produto: custo direto informado à mão, usado quando não há ficha técnica.
ALTER TABLE "products" ADD COLUMN "cost" DECIMAL(12,4);

-- Movimentação de estoque: a explicação do saldo do insumo. Nada aqui é apagado; um
-- lançamento errado é corrigido por outro (ADJUSTMENT).
CREATE TABLE "stock_movements" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "ingredientId" TEXT NOT NULL,
    "type" "StockMovementType" NOT NULL,
    "quantity" DECIMAL(12,3) NOT NULL,
    "balanceAfter" DECIMAL(12,3) NOT NULL,
    "unitCost" DECIMAL(12,4),
    "note" TEXT,
    "userId" TEXT,
    "orderId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_movements_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "stock_movements_restaurantId_createdAt_idx" ON "stock_movements"("restaurantId", "createdAt");
CREATE INDEX "stock_movements_ingredientId_createdAt_idx" ON "stock_movements"("ingredientId", "createdAt");

ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "restaurants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_ingredientId_fkey" FOREIGN KEY ("ingredientId") REFERENCES "ingredients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Ficha técnica: quanto de cada insumo uma unidade vendida do produto consome.
CREATE TABLE "recipe_lines" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "ingredientId" TEXT NOT NULL,
    "quantity" DECIMAL(12,4) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "recipe_lines_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "recipe_lines_productId_ingredientId_key" ON "recipe_lines"("productId", "ingredientId");
CREATE INDEX "recipe_lines_ingredientId_idx" ON "recipe_lines"("ingredientId");

ALTER TABLE "recipe_lines" ADD CONSTRAINT "recipe_lines_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "recipe_lines" ADD CONSTRAINT "recipe_lines_ingredientId_fkey" FOREIGN KEY ("ingredientId") REFERENCES "ingredients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Baixa automática de estoque na venda. Desligada por padrão: só faz sentido depois que a
-- ficha técnica estiver cadastrada, e ligar antes disso só produziria saldo errado.
ALTER TABLE "restaurants" ADD COLUMN "stockAutoConsume" BOOLEAN NOT NULL DEFAULT false;
