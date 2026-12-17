CREATE TABLE "number_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"msisdn" text NOT NULL,
	"reporter_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "number_reports" ADD CONSTRAINT "number_reports_reporter_id_users_id_fk" FOREIGN KEY ("reporter_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "number_reports_once_uq" ON "number_reports" USING btree ("msisdn","reporter_id");--> statement-breakpoint
CREATE INDEX "number_reports_msisdn_idx" ON "number_reports" USING btree ("msisdn","created_at");