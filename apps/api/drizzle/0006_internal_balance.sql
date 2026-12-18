CREATE TABLE "balance_transactions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reference" text NOT NULL,
	"type" text NOT NULL,
	"status" text NOT NULL,
	"initiator_user_id" uuid NOT NULL,
	"sender_balance_id" uuid,
	"receiver_balance_id" uuid,
	"amount" bigint NOT NULL,
	"fee" bigint NOT NULL,
	"total_amount" bigint NOT NULL,
	"transfer_id" uuid,
	"external_provider_ref" text,
	"idempotency_key" text NOT NULL,
	"request_hash" text NOT NULL,
	"metadata" jsonb,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "balance_transactions_reference_unique" UNIQUE("reference"),
	CONSTRAINT "balance_transactions_transfer_id_unique" UNIQUE("transfer_id"),
	CONSTRAINT "balance_tx_amounts_ck" CHECK ("balance_transactions"."amount" > 0 and "balance_transactions"."fee" >= 0 and "balance_transactions"."total_amount" = "balance_transactions"."amount" + "balance_transactions"."fee")
);
--> statement-breakpoint
CREATE TABLE "balances" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"balance" bigint DEFAULT 0 NOT NULL,
	"currency" text DEFAULT 'XOF' NOT NULL,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "balances_user_id_unique" UNIQUE("user_id"),
	CONSTRAINT "balances_non_negative_ck" CHECK ("balances"."balance" >= 0)
);
--> statement-breakpoint
ALTER TABLE "ledger_entries" ALTER COLUMN "transfer_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD COLUMN "balance_tx_id" uuid;--> statement-breakpoint
ALTER TABLE "notification_outbox" ADD COLUMN "balance_tx_id" uuid;--> statement-breakpoint
ALTER TABLE "balance_transactions" ADD CONSTRAINT "balance_transactions_initiator_user_id_users_id_fk" FOREIGN KEY ("initiator_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "balance_transactions" ADD CONSTRAINT "balance_transactions_sender_balance_id_balances_id_fk" FOREIGN KEY ("sender_balance_id") REFERENCES "public"."balances"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "balance_transactions" ADD CONSTRAINT "balance_transactions_receiver_balance_id_balances_id_fk" FOREIGN KEY ("receiver_balance_id") REFERENCES "public"."balances"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "balance_transactions" ADD CONSTRAINT "balance_transactions_transfer_id_transfers_id_fk" FOREIGN KEY ("transfer_id") REFERENCES "public"."transfers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "balances" ADD CONSTRAINT "balances_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "balance_tx_idempotency_uq" ON "balance_transactions" USING btree ("initiator_user_id","idempotency_key");--> statement-breakpoint
CREATE INDEX "balance_tx_sender_idx" ON "balance_transactions" USING btree ("sender_balance_id","created_at");--> statement-breakpoint
CREATE INDEX "balance_tx_receiver_idx" ON "balance_transactions" USING btree ("receiver_balance_id","created_at");--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_balance_tx_id_balance_transactions_id_fk" FOREIGN KEY ("balance_tx_id") REFERENCES "public"."balance_transactions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_outbox" ADD CONSTRAINT "notification_outbox_balance_tx_id_balance_transactions_id_fk" FOREIGN KEY ("balance_tx_id") REFERENCES "public"."balance_transactions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ledger_balance_tx_once_uq" ON "ledger_entries" USING btree ("balance_tx_id","kind","direction");--> statement-breakpoint
CREATE UNIQUE INDEX "notif_outbox_balance_once_uq" ON "notification_outbox" USING btree ("user_id","event","balance_tx_id");--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_one_owner_ck" CHECK (("ledger_entries"."transfer_id" is null) <> ("ledger_entries"."balance_tx_id" is null));--> statement-breakpoint
-- Un solde (à 0) pour chaque compte existant ; les nouveaux comptes le reçoivent à l'inscription.
INSERT INTO "balances" ("user_id") SELECT "id" FROM "users" ON CONFLICT DO NOTHING;
