CREATE TABLE "payment_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"user_id" uuid NOT NULL,
	"amount" bigint NOT NULL,
	"note" text,
	"payout_msisdn" text NOT NULL,
	"payout_network" text NOT NULL,
	"status" text DEFAULT 'OPEN' NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"paid_at" timestamp with time zone,
	"paid_transfer_id" uuid,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "payment_requests_code_unique" UNIQUE("code")
);
--> statement-breakpoint
ALTER TABLE "quotes" ALTER COLUMN "user_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "transfers" ALTER COLUMN "user_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "transfers" ADD COLUMN "request_id" uuid;--> statement-breakpoint
ALTER TABLE "transfers" ADD COLUMN "payer_name" text;--> statement-breakpoint
ALTER TABLE "payment_requests" ADD CONSTRAINT "payment_requests_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "payment_requests_user_idx" ON "payment_requests" USING btree ("user_id","created_at");--> statement-breakpoint
ALTER TABLE "transfers" ADD CONSTRAINT "transfers_request_id_payment_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."payment_requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "transfers_recipient_user_idx" ON "transfers" USING btree ("recipient_user_id","created_at");--> statement-breakpoint
CREATE INDEX "transfers_source_created_idx" ON "transfers" USING btree ("source_msisdn","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "transfers_request_active_uq" ON "transfers" USING btree ("request_id") WHERE "transfers"."request_id" is not null and "transfers"."status" not in ('FAILED', 'REFUNDING', 'REFUNDED');