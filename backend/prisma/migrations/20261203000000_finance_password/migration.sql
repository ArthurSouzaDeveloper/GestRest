-- Senha própria do Financeiro. Aditiva: colunas novas opcionais, restaurante existente
-- começa sem senha (a tela pede para criar no primeiro acesso).
ALTER TABLE "restaurants" ADD COLUMN "financePasswordHash" TEXT;
ALTER TABLE "restaurants" ADD COLUMN "financePasswordSetAt" TIMESTAMP(3);

ALTER TYPE "AuditAction" ADD VALUE 'FINANCE_PASSWORD_CHANGED';
ALTER TYPE "AuditAction" ADD VALUE 'FINANCE_PASSWORD_RESET';
ALTER TYPE "AuditAction" ADD VALUE 'FINANCE_UNLOCK_FAILED';
