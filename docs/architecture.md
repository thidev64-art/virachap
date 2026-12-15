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
Interface commune `PaymentProvider { name, supports, collect, payout, getStatus, verifyWebhook, parseWebhook }` (`apps/api/src/providers/types.ts`) ; l’état de santé vient du disjoncteur du routeur.
Adaptateurs : `moneyfusion`, `moneroo`, plus `mock` pour le dev.
Un routeur choisit le fournisseur selon l'ordre de priorité et un disjoncteur (circuit breaker) par fournisseur : erreurs réseau/5xx/timeout → on bascule automatiquement sur le suivant. Aucune bascule si le premier a peut-être déjà accepté l'opération (état ambigu) : on interroge `getStatus` avant de réessayer, pour ne jamais débiter deux fois.

## Sécurité
- Connexion par numéro + OTP (SMS, simulé en dev), puis PIN à 4 chiffres (haché argon2id) exigé pour chaque transfert.
- Access token JWT 15 min + refresh token rotatif (stocké haché, révocable), cookies httpOnly pour le refresh.
- Limitation de débit (OTP, login, transferts), plafonds par transaction et par jour, verrouillage après 5 PIN faux.
- Validation stricte des entrées (zod), en-têtes de sécurité (helmet), CORS restreint, secrets uniquement via variables d'environnement.
- Webhooks : signature HMAC vérifiée, horodatage, rejeu bloqué ; le statut est toujours re-vérifié via l'API du fournisseur.
- Idempotence sur toutes les opérations d'argent.

## Bascule : règles détaillées (implémentées dans `apps/api/src/modules/transfers/processor.ts`)
- Chaque tentative chez un agrégateur = une ligne `provider_operations` (« leg » : `COLLECT`, `PAYOUT`, `REFUND`) qui enregistre l’agrégateur utilisé. Index unique partiel : au plus **une** tentative non `FAILED` par (transfert, type) → un double paiement est impossible même en cas de webhooks concurrents.
- Erreur de connexion / timeout de connexion / 5xx / 429 / « indisponible » → tentative `FAILED`, agrégateur suivant. Rejet métier 4xx → agrégateur suivant aussi (rien n’a bougé), sans pénaliser le disjoncteur.
- Timeout **après envoi** → tentative `UNKNOWN`, **aucune bascule** ; le réconciliateur (toutes les 30 s) appelle `getStatus` ; seule une erreur confirmée autorise une nouvelle tentative ailleurs. Payout introuvable chez l’agrégateur après 15 min → `needsReview` (revue manuelle, jamais de nouvel envoi automatique).
- Payout échoué partout → `REFUNDING` → remboursement du **total** (montant + frais) au numéro source → `REFUNDED`. Paiement confirmé après expiration de l’encaissement → remboursement automatique.
- Grand livre : comptes `provider:<nom>:clearing`, `liability:customer_funds`, `revenue:fees`. Écritures `COLLECTION` (total), `PAYOUT` (montant), `FEE` (frais), `REFUND` (total) ; chaque écriture = 1 débit + 1 crédit égaux ; en fin de transfert le solde `liability:customer_funds` du transfert est 0.

## API (préfixe `/v1`, JSON)
Erreurs : toujours `{ "error": { "code": "SNAKE_CASE", "message": "texte FR", "details"?: … } }`. Chaque réponse porte `x-request-id`. Montants : entiers XOF. Numéros : format canonique `+228XXXXXXXX` (l’API accepte aussi `90123456`, `228…`, espaces). Auth : `Authorization: Bearer <accessToken>` (JWT 15 min). Le refresh token est **uniquement** dans le cookie httpOnly `vc_refresh` (`Path=/v1/auth`, `SameSite=Strict`, `Secure` en prod) → le front doit appeler avec `credentials: 'include'`, et le web et l’API doivent être sur le même site en prod.

Types communs :
- `Network = 'TMONEY' | 'FLOOZ'`
- `Wallet = { id, network, msisdn, label }`
- `TransferStatus = 'PENDING_COLLECTION' | 'COLLECTED' | 'PAYOUT_PENDING' | 'COMPLETED' | 'FAILED' | 'REFUNDING' | 'REFUNDED'`
- `Transfer = { id, type: 'P2P'|'MERCHANT', status, amount, fee, total, receive, currency: 'XOF', from, to, sourceMsisdn, recipientMsisdn, merchant: {id,name}|null, paymentUrl: string|null, failureReason: string|null, needsReview: boolean, createdAt, updatedAt, events?: [{ status, from, note, at }] }`
  - `paymentUrl` : page de confirmation de l’agrégateur à ouvrir par le payeur tant que `status = PENDING_COLLECTION` (Moneroo/MoneyFusion encaissent via une page hébergée). Le front redirige ou ouvre ce lien, puis interroge `GET /transfers/:id`. Retour de l’agrégateur vers `APP_PUBLIC_URL/transfers/return?transferId=…`.

| Méthode | Route | Corps / paramètres | Réponse |
|---|---|---|---|
| GET | `/health` | – | `{ status: 'ok'|'degraded'|'down', db: {status, kind}, providers: [{ name, state: 'closed'|'open'|'half-open', failures }], time }` |
| GET | `/networks` | – | `{ networks: [{ id, label, prefixes }] }` |
| POST | `/auth/otp/request` | `{ phone }` | `{ sent: true, expiresIn: 300, devCode? }` (`devCode` seulement hors production). 429 `OTP_COOLDOWN` (60 s, `details.retryAfter`), 429 `OTP_TOO_MANY` (5/h) |
| POST | `/auth/otp/verify` | `{ phone, code }` (6 chiffres) | `{ accessToken, expiresIn: 900, user: { id, phone, hasPin }, needsPin }` + cookie. Erreurs `OTP_INVALID` (`details.remainingAttempts`), `OTP_EXPIRED`, `OTP_LOCKED` (5 essais). Le numéro de connexion est lié automatiquement comme portefeuille. |
| POST | `/auth/pin` (auth) | `{ pin, currentPin? }` | `{ ok: true }`. `WEAK_PIN` (0000, 1234…), `PIN_ALREADY_SET` (changer = fournir `currentPin`) |
| POST | `/auth/refresh` | (cookie) | `{ accessToken, expiresIn }` + nouveau cookie. `REFRESH_REUSED` (réutilisation → toute la famille révoquée), `INVALID_REFRESH`, `NO_REFRESH` |
| POST | `/auth/logout` | (cookie) | `{ ok: true }` |
| GET | `/me` (auth) | – | `{ id, phone, hasPin, createdAt, wallets: Wallet[] }` |
| POST | `/wallets` (auth) | `{ network, msisdn, label? }` | 201 `Wallet`. `NETWORK_MISMATCH`, `WALLET_EXISTS`, `TOO_MANY_WALLETS` |
| DELETE | `/wallets/:id` (auth) | – | `{ ok: true }` |
| GET | `/contacts/recent` (auth) | – | `{ contacts: [{ msisdn, network, lastAt, count }] }` |
| POST | `/quotes` (auth) | `{ amount, from, to, recipientMsisdn }` | 201 `{ quoteId, amount, fee, total, receive, from, to, recipientMsisdn, currency, expiresAt }`. `AMOUNT_TOO_LOW` (<100), `AMOUNT_TOO_HIGH` (>500 000), `DAILY_LIMIT_EXCEEDED` (422, 2 000 000/jour), `NETWORK_MISMATCH` |
| POST | `/transfers` (auth) | `{ quoteId, sourceMsisdn, pin }` + en-tête `Idempotency-Key` (8–128 car. `[A-Za-z0-9_-:.]`) | 201 `Transfer` ; même clé + même corps → 200 même transfert (en-tête `Idempotent-Replayed: true`) ; même clé + autre corps → 409 `IDEMPOTENCY_KEY_REUSED`. Autres : `IDEMPOTENCY_KEY_REQUIRED`, `INVALID_PIN` (401, `details.remainingAttempts`), `PIN_LOCKED` (423, 30 min après 5 erreurs), `PIN_NOT_SET` (403), `QUOTE_EXPIRED`, `QUOTE_ALREADY_USED` (409), `SOURCE_NOT_LINKED` (le numéro source doit être un portefeuille lié), `SAME_NUMBER` |
| GET | `/transfers?cursor=&limit=` (auth) | `limit` 1–50 (déf. 20) | `{ items: Transfer[] (sans events), nextCursor: string|null }` |
| GET | `/transfers/:id` (auth) | – | `Transfer` avec `events` |
| POST | `/merchant` (auth) | `{ name, network, msisdn }` | 201 `{ id, name, network, msisdn, active }` (squelette phase 2, KYC à faire) |
| GET | `/merchant` (auth) | – | `{ merchants: [...] }` |
| GET | `/merchant/qr?amount=&ttl=&merchantId=` (auth) | `ttl` 30–86400 s (déf. 300) | `{ qr: 'VC1.<payload>.<hmac>', merchant: {id,name}, amount|null, expiresAt, nonce }` |
| POST | `/merchant/pay` (auth) | `{ qr, amount?, sourceMsisdn, pin }` + `Idempotency-Key` | 201 `Transfer` (type `MERCHANT`, frais 0 pour le payeur). `QR_INVALID`, `QR_EXPIRED`, `QR_ALREADY_USED` (409, QR à usage unique), `AMOUNT_REQUIRED`, `AMOUNT_MISMATCH` |
| POST | `/webhooks/:provider` | corps brut de l’agrégateur | `{ received: true, duplicate? }`. 401 `INVALID_SIGNATURE`, 400 `STALE_WEBHOOK` (> 5 min), 404 opération inconnue, 503 → l’agrégateur réessaie |

Limites de débit (par IP) : 120 req/min global, OTP 5/min, vérification OTP 10/min, transferts 10/min, devis 30/min → 429 `RATE_LIMITED`.

Numéros Togo : `+228` suivi de 8 chiffres. T-Money/Yas : préfixes 90–93, 70–73 ; Flooz/Moov : 96–99, 78–79 (à confirmer, centralisé dans `apps/api/src/config/networks.ts`). Barème de frais et plafonds : `apps/api/src/config/fees.ts` (à valider).

## Lancer l’API
- `npm install` à la racine, puis `npm run dev -w apps/api` (PGlite dans `apps/api/.data/pglite`, fournisseur `mock` qui confirme automatiquement encaissement et paiement après 1,5 s via un vrai webhook signé).
- `npm run test -w apps/api` (vitest, PGlite en mémoire), `npm run build -w apps/api`, `npm run db:generate -w apps/api` après modification de `src/db/schema.ts` (migrations appliquées au démarrage).
- Variables : voir `apps/api/.env.example`. En production le démarrage échoue si `DATABASE_URL`, `JWT_SECRET`, `MERCHANT_QR_SECRET`, `CORS_ORIGINS`, `PROVIDERS` ou les secrets des agrégateurs manquent ou sont faibles ; `mock` y est interdit.
