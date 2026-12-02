-- Pagamento criado por uma rotina automática (conclusão pelo tempo estimado, entrega
-- automática de retirada) e não por alguém no caixa. Aditiva e com default: pagamentos
-- já existentes continuam valendo como recebimento manual, que é o que eles são.
ALTER TABLE "payments" ADD COLUMN "automatic" BOOLEAN NOT NULL DEFAULT false;
