-- Pausa dos pedidos online separada por Entrega e Retirada. Aditiva: colunas novas com
-- default; quem estava pausado continua pausado nos dois tipos, com o mesmo recado.
ALTER TABLE "restaurants" ADD COLUMN "deliveryPaused" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "restaurants" ADD COLUMN "deliveryPausedReason" TEXT;
ALTER TABLE "restaurants" ADD COLUMN "deliveryPausedAt" TIMESTAMP(3);
ALTER TABLE "restaurants" ADD COLUMN "deliveryPausedAuto" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "restaurants" ADD COLUMN "pickupPaused" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "restaurants" ADD COLUMN "pickupPausedReason" TEXT;
ALTER TABLE "restaurants" ADD COLUMN "pickupPausedAt" TIMESTAMP(3);
ALTER TABLE "restaurants" ADD COLUMN "pickupPausedAuto" BOOLEAN NOT NULL DEFAULT false;

UPDATE "restaurants"
SET "deliveryPaused" = true,
    "deliveryPausedReason" = "onlineOrdersPausedReason",
    "deliveryPausedAt" = "onlineOrdersPausedAt",
    "deliveryPausedAuto" = "onlineOrdersPausedAuto",
    "pickupPaused" = true,
    "pickupPausedReason" = "onlineOrdersPausedReason",
    "pickupPausedAt" = "onlineOrdersPausedAt",
    "pickupPausedAuto" = "onlineOrdersPausedAuto"
WHERE "onlineOrdersPaused" = true;
