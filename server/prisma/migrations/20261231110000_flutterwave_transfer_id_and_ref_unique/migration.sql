ALTER TABLE "RewardRedemption"
  ADD COLUMN IF NOT EXISTS "transferId" TEXT;

ALTER TABLE "InstantRewardWinner"
  ADD COLUMN IF NOT EXISTS "transferId" TEXT;

UPDATE "RewardRedemption" SET "transactionRef" = NULL WHERE BTRIM("transactionRef") = '';
UPDATE "InstantRewardWinner" SET "paymentReference" = NULL WHERE BTRIM("paymentReference") = '';

CREATE UNIQUE INDEX IF NOT EXISTS "RewardRedemption_transactionRef_key" ON "RewardRedemption"("transactionRef");
CREATE INDEX IF NOT EXISTS "RewardRedemption_transferId_idx" ON "RewardRedemption"("transferId");

CREATE UNIQUE INDEX IF NOT EXISTS "InstantRewardWinner_paymentReference_key" ON "InstantRewardWinner"("paymentReference");
CREATE INDEX IF NOT EXISTS "InstantRewardWinner_transferId_idx" ON "InstantRewardWinner"("transferId");
