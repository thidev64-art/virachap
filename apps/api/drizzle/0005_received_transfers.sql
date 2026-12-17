ALTER TABLE "quotes" ADD COLUMN "recipient_by_username" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "transfers" ADD COLUMN "recipient_by_username" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- Jusqu'ici, un destinataire n'était lié que lors d'un envoi par pseudo.
UPDATE "quotes" SET "recipient_by_username" = true WHERE "recipient_user_id" IS NOT NULL AND "type" = 'P2P';--> statement-breakpoint
UPDATE "transfers" SET "recipient_by_username" = true WHERE "recipient_user_id" IS NOT NULL AND "type" = 'P2P';--> statement-breakpoint
-- Envois par numéro vers le numéro de connexion (vérifié) d'un utilisateur : le destinataire les voit désormais.
UPDATE "transfers" t SET "recipient_user_id" = u."id" FROM "users" u WHERE t."type" = 'P2P' AND t."recipient_user_id" IS NULL AND u."phone" = t."recipient_msisdn" AND u."id" IS DISTINCT FROM t."user_id";
