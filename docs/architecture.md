# ViraChap — architecture

## Produit
- Transfert d'argent entre T-Money (Togocel, devenu **Mixx by Yas**) et Flooz (**Moov Africa** Togo), dans les deux sens. Devise : XOF (FCFA), montants entiers.
- Plus tard : paiement marchand (QR code d'abord ; Bluetooth/NFC seulement dans l'app native).

## Monorepo (npm workspaces)
- `apps/web` : React 19 + Vite + TypeScript. Mobile-first, design system maison, barre du bas « liquid glass » style iOS 26 sur toutes les plateformes.
- `apps/api` : Node 24 + TypeScript (Fastify), Drizzle ORM, PostgreSQL en prod, PGlite (Postgres embarqué) en dev et en test pour tourner sans installation.

## Flux d'un transfert
1. `POST /v1/quotes` : montant, réseau source, réseau destination → frais, total à débiter, montant reçu. Le devis expire après 5 min.
2. `POST /v1/transfers` (en-tête `Idempotency-Key` obligatoire, PIN requis) → crée le transfert `PENDING_COLLECTION`, lance l'encaissement (collect) sur le réseau source via l'agrégateur actif.
3. Webhook de l'agrégateur (signature vérifiée) → `COLLECTED` → lance le paiement (payout) sur le réseau destination → `PAYOUT_PENDING` → `COMPLETED`.
4. Si le payout échoue sur tous les agrégateurs → `REFUNDING` → remboursement sur le numéro source → `REFUNDED`. Toujours journalisé dans le grand livre (écritures en partie double).

Statuts : `PENDING_COLLECTION, COLLECTED, PAYOUT_PENDING, COMPLETED, FAILED, REFUNDING, REFUNDED`.

## Agrégateurs et bascule
Interface commune `PaymentProvider { collect, payout, getStatus, verifyWebhook, healthy }`.
Adaptateurs : `moneyfusion`, `moneroo`, plus `mock` pour le dev.
Un routeur choisit le fournisseur selon l'ordre de priorité et un disjoncteur (circuit breaker) par fournisseur : erreurs réseau/5xx/timeout → on bascule automatiquement sur le suivant. Aucune bascule si le premier a peut-être déjà accepté l'opération (état ambigu) : on interroge `getStatus` avant de réessayer, pour ne jamais débiter deux fois.

## Sécurité
- Connexion par numéro + OTP (SMS, simulé en dev), puis PIN à 4 chiffres (haché argon2id) exigé pour chaque transfert.
- Access token JWT 15 min + refresh token rotatif (stocké haché, révocable), cookies httpOnly pour le refresh.
- Limitation de débit (OTP, login, transferts), plafonds par transaction et par jour, verrouillage après 5 PIN faux.
- Validation stricte des entrées (zod), en-têtes de sécurité (helmet), CORS restreint, secrets uniquement via variables d'environnement.
- Webhooks : signature HMAC vérifiée, horodatage, rejeu bloqué ; le statut est toujours re-vérifié via l'API du fournisseur.
- Idempotence sur toutes les opérations d'argent.

## API (préfixe `/v1`, JSON)
- `POST /auth/otp/request` `{ phone }` → `{ sent: true }`
- `POST /auth/otp/verify` `{ phone, code }` → `{ accessToken, user, needsPin }` (+ cookie refresh)
- `POST /auth/pin` `{ pin }` (définir le PIN)
- `POST /auth/refresh`, `POST /auth/logout`
- `GET /me` → profil + numéros liés `{ id, network: 'TMONEY'|'FLOOZ', msisdn, label }`
- `POST /wallets` `{ network, msisdn, label }`
- `GET /contacts/recent`
- `POST /quotes` `{ amount, from: 'TMONEY'|'FLOOZ', to: 'TMONEY'|'FLOOZ', recipientMsisdn }` → `{ quoteId, amount, fee, total, receive, expiresAt }`
- `POST /transfers` `{ quoteId, sourceMsisdn, pin }` + `Idempotency-Key` → transfert
- `GET /transfers?cursor=` et `GET /transfers/:id`
- `GET /merchant/qr` / `POST /merchant/pay` (phase 2)
- `POST /webhooks/:provider`
- `GET /health`

Numéros Togo : `+228` suivi de 8 chiffres. T-Money/Yas : préfixes 90–93, 70–73 ; Flooz/Moov : 96–99, 78–79 (à confirmer, centralisé dans un seul fichier).
