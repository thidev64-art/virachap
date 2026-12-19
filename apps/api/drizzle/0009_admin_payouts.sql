ALTER TABLE "founder_withdrawals" ADD COLUMN "mode" text DEFAULT 'MANUAL_RECORD' NOT NULL;--> statement-breakpoint
ALTER TABLE "founder_withdrawals" ADD COLUMN "purpose" text DEFAULT 'PROFIT_PAYOUT' NOT NULL;--> statement-breakpoint
ALTER TABLE "founder_withdrawals" ADD COLUMN "status" text DEFAULT 'COMPLETED' NOT NULL;--> statement-breakpoint
ALTER TABLE "founder_withdrawals" ADD COLUMN "provider_fee" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "founder_withdrawals" ADD COLUMN "provider_fee_estimated" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "founder_withdrawals" ADD COLUMN "total_deducted" bigint;--> statement-breakpoint
-- Retraits manuels existants : COMPLETED, sans frais, total déduit = montant.
UPDATE "founder_withdrawals" SET "total_deducted" = "amount";--> statement-breakpoint
ALTER TABLE "founder_withdrawals" ALTER COLUMN "total_deducted" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "founder_withdrawals" ADD COLUMN "network" text;--> statement-breakpoint
ALTER TABLE "founder_withdrawals" ADD COLUMN "recipient_phone" text;--> statement-breakpoint
ALTER TABLE "founder_withdrawals" ADD COLUMN "transfer_id" uuid;--> statement-breakpoint
ALTER TABLE "founder_withdrawals" ADD COLUMN "external_provider_ref" text;--> statement-breakpoint
ALTER TABLE "founder_withdrawals" ADD COLUMN "idempotency_key" text;--> statement-breakpoint
ALTER TABLE "founder_withdrawals" ADD COLUMN "request_hash" text;--> statement-breakpoint
ALTER TABLE "founder_withdrawals" ADD COLUMN "expense_name" text;--> statement-breakpoint
ALTER TABLE "founder_withdrawals" ADD COLUMN "expense_category" text;--> statement-breakpoint
ALTER TABLE "founder_withdrawals" ADD COLUMN "linked_expense_id" uuid;--> statement-breakpoint
ALTER TABLE "founder_withdrawals" ADD COLUMN "completed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "founder_withdrawals" ADD CONSTRAINT "founder_withdrawals_transfer_id_transfers_id_fk" FOREIGN KEY ("transfer_id") REFERENCES "public"."transfers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "founder_withdrawals_idempotency_uq" ON "founder_withdrawals" USING btree ("idempotency_key");--> statement-breakpoint
CREATE UNIQUE INDEX "founder_withdrawals_transfer_uq" ON "founder_withdrawals" USING btree ("transfer_id");--> statement-breakpoint
ALTER TABLE "founder_withdrawals" ADD CONSTRAINT "founder_withdrawals_total_ck" CHECK ("founder_withdrawals"."provider_fee" >= 0 and "founder_withdrawals"."total_deducted" = "founder_withdrawals"."amount" + "founder_withdrawals"."provider_fee");