# Déployer ViraChap : Supabase + Fly.io + Vercel

```
Navigateur ──▶ Vercel (appli web, apps/web)
                 └─ /v1/*  ──réécriture──▶ Fly.io (API, apps/api) ──▶ Supabase (PostgreSQL)
MoneyFusion (webhooks) ───────────────────▶ Fly.io directement
```

L'appli et l'API sont servies **sur le même domaine** (celui de Vercel) grâce à la réécriture `/v1/*` de
`apps/web/vercel.json`. Le cookie de session (`vc_refresh`, httpOnly, SameSite=Strict) est donc accepté par
Safari / iOS : pas de déconnexion à chaque rechargement (donc pas de SMS payant en trop). Aucune clé ni aucun
secret n'est dans le dépôt : tout se règle dans les tableaux de bord ci-dessous.

---

## 1. Supabase (base PostgreSQL)

1. Créer un projet, région **Europe (Paris `eu-west-3` ou Francfort)**, proche de Fly `cdg`.
2. *Project Settings → Database → Connection string → URI*. Deux choix :
   - **Connexion directe** `db.<ref>.supabase.co:5432` (IPv6, parfaite depuis Fly) ;
   - ou **Session pooler** `aws-0-<region>.pooler.supabase.com:5432` (IPv4).
   Ne pas utiliser le *Transaction pooler* (port 6543) pour les migrations.
3. *Database → SSL Configuration → Download certificate* : c'est `DATABASE_CA_CERT` (connexion TLS vérifiée).
4. Rien d'autre à créer : les tables sont créées par les migrations Drizzle (`apps/api/drizzle/0000` → `0010`),
   appliquées automatiquement à chaque déploiement (`release_command`).

| Variable | Valeur |
|---|---|
| `DATABASE_URL` | `postgresql://postgres:<mot-de-passe>@db.<ref>.supabase.co:5432/postgres` |
| `DATABASE_CA_CERT` | contenu du certificat `.crt` téléchargé (PEM) |

---

## 2. Fly.io (API)

Installer `flyctl`, puis **depuis la racine du dépôt** :

```bash
fly apps create virachap-api            # ou un autre nom : reporter-le dans apps/api/fly.toml (app = …) ET dans apps/web/vercel.json
fly ips allocate-egress --app virachap-api -r cdg   # IP SORTANTE fixe (IPv4 + IPv6) pour la liste blanche MoneyFusion
```

> **MoneyFusion n'accepte que les IP déclarées.** Après `allocate-egress`, déclarer l'**IPv4** affichée
> (et l'IPv6 si leur tableau de bord l'accepte) dans MoneyFusion. L'image force déjà les sorties en IPv4
> (`NODE_OPTIONS=--dns-result-order=ipv4first`). Vérifier : `fly ips list --app virachap-api`.

### Secrets (`fly secrets set`)

Générer chaque secret aléatoire avec :
`node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`
et les clés VAPID avec `npx web-push generate-vapid-keys`.

```bash
fly secrets set --app virachap-api \
  DATABASE_URL="postgresql://postgres:…@db.<ref>.supabase.co:5432/postgres" \
  DATABASE_CA_CERT="$(cat prod-ca-2021.crt)" \
  JWT_SECRET="…32+ caractères aléatoires…" \
  MERCHANT_QR_SECRET="…32+ caractères aléatoires…" \
  CORS_ORIGINS="https://virachap.vercel.app" \
  PUBLIC_API_URL="https://virachap-api.fly.dev" \
  APP_PUBLIC_URL="https://virachap.vercel.app" \
  MONEYFUSION_PAYIN_URL="…" \
  MONEYFUSION_PRIVATE_KEY="…" \
  MONEYFUSION_WEBHOOK_SECRET="…32+ caractères aléatoires…" \
  SMSPRO_API_KEY="…" \
  VAPID_PUBLIC_KEY="…" \
  VAPID_PRIVATE_KEY="…" \
  VAPID_SUBJECT="mailto:contact@votre-domaine" \
  ADMIN_PHONES="+228XXXXXXXX"
```

Facultatif : `ENABLE_INTERNAL_BALANCE` (valeur de départ du portefeuille ; ensuite piloté depuis
*/admin → Interrupteurs & Services*), `ADMIN_TELEGRAM_BOT_TOKEN` / `ADMIN_TELEGRAM_CHAT_ID`,
`ADMIN_ALERT_WEBHOOK_URL`, `MONEYFUSION_WITHDRAW_MODE_TMONEY` / `_FLOOZ`, `SMSPRO_SENDER_ID`.

Déjà fixées dans `apps/api/fly.toml` (non secrètes) : `NODE_ENV=production`, `PORT=3000`,
`TRUST_PROXY=2`, `COOKIE_SECURE=true`, `RATE_LIMIT_ENABLED=true`, `SMS_PROVIDER=smspro`,
`PROVIDERS=moneyfusion`. L'API **refuse de démarrer** s'il manque un secret obligatoire (message explicite
dans `fly logs`).

### Déployer

```bash
fly deploy . --config apps/api/fly.toml --dockerfile apps/api/Dockerfile
fly scale count 1 --app virachap-api    # UNE seule machine : les tâches de fond tournent dans le processus
fly logs --app virachap-api
curl https://virachap-api.fly.dev/v1/health
```

`min_machines_running = 1` et `auto_stop_machines = "off"` : la réconciliation MoneyFusion, les notifications
push et le radar d'alertes ne s'arrêtent jamais.

### Webhooks MoneyFusion → **directement Fly.io**

Les webhooks ne passent **pas** par Vercel. L'API construit elle-même l'URL de webhook signée à partir de
`PUBLIC_API_URL` : il suffit que `PUBLIC_API_URL` soit l'adresse **Fly** (`https://virachap-api.fly.dev`).
Si le tableau de bord MoneyFusion demande une URL de webhook, mettre aussi l'adresse Fly
(`https://virachap-api.fly.dev/v1/webhooks/moneyfusion`), jamais celle de Vercel.

### IP réelle et limites SMS par IP

`TRUST_PROXY=2` : l'API croit les deux relais (proxy Fly + réécriture Vercel) et lit l'IP du client dans
`X-Forwarded-For` : la limite de 15 codes SMS par heure et par IP s'applique au vrai client.
Quelqu'un qui appelle `*.fly.dev` directement peut fausser cet en-tête : les plafonds **par numéro**
(60 s, 5/heure, 10/jour) restent la vraie protection.

---

## 3. Vercel (appli web)

1. *Add New → Project*, importer le dépôt GitHub.
2. **Root Directory : `apps/web`** (Vercel détecte Vite et les workspaces npm).
3. **Avant le premier déploiement**, dans `apps/web/vercel.json`, remplacer l'adresse Fly de la première
   réécriture par celle de votre app :
   ```json
   { "source": "/v1/:path*", "destination": "https://virachap-api.fly.dev/v1/:path*" }
   ```
   (`virachap-api` = le nom donné à `fly apps create`). Committer, pousser.
4. Variables d'environnement (*Settings → Environment Variables*, Production) :

| Variable | Valeur |
|---|---|
| `VITE_USE_MOCK` | `false` |
| `VITE_API_URL` | **vide** (même domaine grâce à la réécriture) |

5. Reporter l'adresse finale de l'appli (`https://<projet>.vercel.app` ou votre domaine) dans les secrets
   Fly `CORS_ORIGINS` et `APP_PUBLIC_URL`, puis `fly deploy` (ou `fly secrets set`, qui redémarre l'API).

`vercel.json` renvoie aussi toutes les routes (`/admin`, `/p/:code`, `/portefeuille`…) vers `index.html` :
un rechargement de page fonctionne partout.

---

## 4. Après la mise en ligne

- Se connecter avec un numéro de `ADMIN_PHONES` → `/admin`.
- *Interrupteurs & Services* : état du **Portefeuille Interne (Contrôle Maître)**, du paiement QR, des opérateurs.
- *Tarifs & Plafonds* : vérifier les frais (Pont Direct et paiement QR à 7 % + 50 FCFA par défaut).
- *Système & BDD* : base PostgreSQL, carte « SMS de connexion » (envoi réel, coût du mois).
- Régénérer toute clé (MoneyFusion, SMSPro) qui aurait circulé en clair pendant les tests.
