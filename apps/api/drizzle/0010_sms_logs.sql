CREATE TABLE "sms_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"phone_masked" text NOT NULL,
	"phone_hash" text NOT NULL,
	"ip_hash" text,
	"provider" text NOT NULL,
	"purpose" text DEFAULT 'OTP' NOT NULL,
	"status" text DEFAULT 'PENDING' NOT NULL,
	"error_code" text,
	"provider_message_id" text,
	"segments" integer DEFAULT 1 NOT NULL,
	"cost_fcfa" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"completed_at" timestamp with time zone,
	CONSTRAINT "sms_logs_cost_ck" CHECK ("sms_logs"."cost_fcfa" >= 0 and "sms_logs"."segments" >= 1)
);
--> statement-breakpoint
CREATE INDEX "sms_logs_created_idx" ON "sms_logs" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "sms_logs_ip_created_idx" ON "sms_logs" USING btree ("ip_hash","created_at");--> statement-breakpoint
CREATE INDEX "sms_logs_provider_created_idx" ON "sms_logs" USING btree ("provider","created_at");