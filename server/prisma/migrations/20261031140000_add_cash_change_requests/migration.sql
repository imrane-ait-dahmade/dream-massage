-- Additive only: cash balance correction request workflow (ASSISTANT request + OWNER/ADMIN approval).
-- No DROP / RENAME / destructive ALTER on existing production tables.

-- CreateEnum
CREATE TYPE "CashChangeRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- CreateTable
CREATE TABLE "cash_change_requests" (
    "id" TEXT NOT NULL,
    "cash_account_id" TEXT NOT NULL,
    "requested_by_user_id" TEXT,
    "reviewed_by_user_id" TEXT,
    "original_balance" DECIMAL(12,2) NOT NULL,
    "desired_balance" DECIMAL(12,2) NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "CashChangeRequestStatus" NOT NULL DEFAULT 'PENDING',
    "review_note" TEXT,
    "reviewed_at" TIMESTAMP(3),
    "cash_account_updated_at_at_request" TIMESTAMP(3) NOT NULL,
    "applied_movement_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "cash_change_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "cash_change_requests_cash_account_id_idx" ON "cash_change_requests"("cash_account_id");

-- CreateIndex
CREATE INDEX "cash_change_requests_status_idx" ON "cash_change_requests"("status");

-- CreateIndex
CREATE INDEX "cash_change_requests_requested_by_user_id_idx" ON "cash_change_requests"("requested_by_user_id");

-- CreateIndex
CREATE INDEX "cash_change_requests_created_at_idx" ON "cash_change_requests"("created_at");

-- At most one PENDING request per cash account (concurrency safety)
CREATE UNIQUE INDEX "unique_pending_cash_change_per_account"
  ON "cash_change_requests"("cash_account_id")
  WHERE "status" = 'PENDING';

-- AddForeignKey (Restrict / SetNull only — never Cascade historical rows)
ALTER TABLE "cash_change_requests"
  ADD CONSTRAINT "cash_change_requests_cash_account_id_fkey"
  FOREIGN KEY ("cash_account_id") REFERENCES "cash_accounts"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "cash_change_requests"
  ADD CONSTRAINT "cash_change_requests_requested_by_user_id_fkey"
  FOREIGN KEY ("requested_by_user_id") REFERENCES "users"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "cash_change_requests"
  ADD CONSTRAINT "cash_change_requests_reviewed_by_user_id_fkey"
  FOREIGN KEY ("reviewed_by_user_id") REFERENCES "users"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "cash_change_requests"
  ADD CONSTRAINT "cash_change_requests_applied_movement_id_fkey"
  FOREIGN KEY ("applied_movement_id") REFERENCES "cash_movements"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
