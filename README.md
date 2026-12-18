# HELYS PMS — Système de Gestion Hôtelière (Algérie)

PMS hôtelier complet conçu pour les hôtels indépendants et petits groupes algériens (1★–5★) : Front Desk, Inventaire, Grand Livre REA immuable (chaîné SHA-256), Caisse aveugle, Fiscalité DZ (TVA 9 % / 19 % / IFU, Droit de Timbre LF 2025/2026, Taxe de séjour, G50 & SCF), Fiche de Police 24h (Loi 08-11), OCR MRZ hors-ligne et Night Audit.

---

## 1. Prérequis

- **Node.js 22.18+** (ou 22.13+ avec `node:sqlite` + type stripping natif)
- **Docker + Docker Compose v2** (pour le packaging production Box locale ou VPS)

---

## 2. Lancement en développement local

```bash
cp .env.example .env
# Renseigner HELYS_SESSION_SECRET (32+ caractères) dans .env
npm ci
npm run doctor
npm run dev
```

Commandes de vérification :

```bash
npm run typecheck   # tsc --noEmit (strict: true)
npm run lint        # oxlint (0 erreur, 0 warning)
npm test            # suite complète core + infra + ui
npm run build       # build Vite code-splitté dans diyafa/dist
```

---

## 3. Déploiement Local-First Box (< 5 minutes)

1. Copier `.env.example` vers `.env` :
   ```dotenv
   HELYS_DEPLOY_MODE=local-box
   HELYS_DOMAIN=hotel.local.helys.dz
   HELYS_SESSION_SECRET=<générer 64 caractères hex aléatoires>
   HELYS_SEED_MODE=production
   HELYS_SEED_PASSWORD=<mot de passe manager fort>
   HELYS_SEED_MANAGER_PIN=<PIN 4 chiffres non trivial>
   HELYS_TRUST_PROXY=true
   HELYS_COOKIE_SECURE=true
   ```
2. Monter le profil Caddy local et démarrer :
   ```bash
   cp Caddyfile.local Caddyfile
   docker compose -f docker-compose.prod.yml up -d --build
   ```
3. Vérifier la santé : `curl -k https://hotel.local.helys.dz/api/health` → `{"ok":true,"deployMode":"local-box"}`.

---

## 4. Déploiement VPS HOSTARTS (Alger)

1. Pointer l'enregistrement DNS `A` du domaine (ex. `pms.monhotel.dz`) vers l'IP publique du VPS HOSTARTS et ouvrir les ports `80` et `443`.
2. Configurer `.env` avec `HELYS_DEPLOY_MODE=cloud-vps` et `HELYS_DOMAIN=pms.monhotel.dz`.
3. Activer le profil Caddy Let's Encrypt :
   ```bash
   cp Caddyfile.vps Caddyfile
   docker compose -f docker-compose.prod.yml up -d --build
   ```
   Caddy génère et renouvelle automatiquement le certificat TLS Let's Encrypt avec HSTS.

---

## 5. Checklist de recette hôtel (8 points avant mise en service)

1. **Onboarding & Fiscalité :** vérifier NIF, NIS, RC, AI, régime `REEL`/`IFU`, TVA 9 %/19 % et taxe de séjour dans *Paramètres → Établissements*.
2. **Comptes & PIN :** créer les comptes `RECEPTION`, `HOUSEKEEPING`, `AUDITOR` ; vérifier l'absence de PIN trivial (`0000`, `1234`, `4829`).
3. **Cycle Réservation / Walk-in :** tester un Walk-in multi-adultes, une prolongation, un départ anticipé et le Room Diary 7 jours.
4. **Caisse & Timbre :** ouvrir une session de caisse, encaisser en espèces avec droit de timbre, vérifier la clôture aveugle en `RECEPTION`.
5. **Facturation & Avoir :** émettre une facture `INV`, vérifier le PDF UTF-8 (accents FR + arabe) en `ORIGINAL` puis `DUPLICATA`, et émettre un avoir `CN`.
6. **Police 24h & MRZ :** tester le scan MRZ hors-ligne, l'alerte 24h client étranger et l'export CSV/PDF police.
7. **Night Audit & SCF/G50 :** clôturer la journée comptable (`imbalanceCentimes = 0`) et exporter le journal CSV SCF + G50.
8. **Test de restauration Backup :** déclencher une sauvegarde depuis *Paramètres → Hébergement & Sauvegardes*, vérifier `PRAGMA integrity_check=ok` + SHA-256, et tester le téléchargement de l'archive `.sqlite`.
