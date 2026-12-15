# ViraChap

Transferts instantanés entre **T-Money (Mixx by Yas)** et **Flooz (Moov Africa)** au Togo, puis paiement marchand par QR code.

- `apps/web` : front React (Vite + TypeScript), mobile-first, design system ViraChap.
- `apps/api` : back-end Node sécurisé, deux agrégateurs (MoneyFusion, Moneroo) avec bascule automatique.

Voir `docs/architecture.md`.

## Lancer en local

```bash
npm install
npm run dev:api   # API sur http://127.0.0.1:3000 (PGlite + agrégateur simulé)
npm run dev:web   # Front sur http://localhost:5173
```

- Front seul en mode démo : `VITE_USE_MOCK=true` (code OTP 123456).
- Front branché sur l'API : copier `apps/web/.env.example` en `apps/web/.env` avec `VITE_USE_MOCK=false` ; le code OTP s'affiche en dev.
- Tests : `npm test`.
