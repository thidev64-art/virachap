CREATE TABLE "admin_audit_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"admin_user_id" uuid NOT NULL,
	"action" text NOT NULL,
	"details" jsonb,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "founder_withdrawals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"amount" bigint NOT NULL,
	"withdrawal_date" timestamp with time zone NOT NULL,
	"method" text NOT NULL,
	"reference" text,
	"note" text,
	"forced" boolean DEFAULT false NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "founder_withdrawals_amount_ck" CHECK ("founder_withdrawals"."amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "operating_expenses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"category" text NOT NULL,
	"billing_cycle" text NOT NULL,
	"amount_fcfa" bigint NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"next_billing_date" timestamp with time zone,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "operating_expenses_amount_ck" CHECK ("operating_expenses"."amount_fcfa" >= 0)
);
--> statement-breakpoint
ALTER TABLE "provider_operations" ADD COLUMN "provider_fee" bigint;--> statement-breakpoint
ALTER TABLE "provider_operations" ADD COLUMN "provider_fee_estimated" boolean;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "role" text DEFAULT 'USER' NOT NULL;--> statement-breakpoint
ALTER TABLE "admin_audit_logs" ADD CONSTRAINT "admin_audit_logs_admin_user_id_users_id_fk" FOREIGN KEY ("admin_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "founder_withdrawals" ADD CONSTRAINT "founder_withdrawals_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "admin_audit_created_idx" ON "admin_audit_logs" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "founder_withdrawals_date_idx" ON "founder_withdrawals" USING btree ("withdrawal_date");--> statement-breakpoint
-- Opérations réussies d'avant cette migration : frais de l'agrégateur estimés (3,1 % encaissement, 2,5 % versement), arrondis au franc supérieur.
UPDATE "provider_operations" SET "provider_fee" = CASE WHEN "kind" = 'COLLECT' THEN ceil("amount" * 310 / 10000.0)::bigint ELSE ceil("amount" * 250 / 10000.0)::bigint END, "provider_fee_estimated" = true WHERE "status" = 'SUCCEEDED' AND "provider_fee" IS NULL;
