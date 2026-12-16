# STACK TECHNIQUE — HELYS PMS V2

**Projet :** HELYS PMS V2 (Local-First Hotel Management System & Standalone LAN Hub)  
**Philosophie technique :** *Zero Cloud Lock-In · Zero Native C++ Build Fragility · 100 % Offline Capable · Audit-Ready*

---

## 1. Vue d'ensemble par couche

| Couche | Technologie retenue | Rôle précis | Justification métier (Algérie / terrain) |
|---|---|---|---|
| **Interface Client (SPA)** | **React 19** + **Vite 8** | Application Web réactive (Desktop, Réception, Direction, Compagnon Mobile Wi-Fi) | Chargement instantané, zéro dépendance CDN externe, compatibilité navigateurs Chrome ≥ 108 (Windows 7 SP1 à Windows 11 & smartphones Android/iOS). |
| **Stylisation & i18n** | **CSS Design Tokens** + moteur i18n interne (`FR` / `AR` RTL / `EN`) | Thèmes couleur hôteliers, mode nuit, bascule RTL intégrale, tailles adaptatives (`md`/`xl`) | Aucun framework CSS lourd requis au runtime ; rendu net à l'impression A4 (Factures, Fiches Police, G50). |
| **Packaging Bureau** | **Electron 22** + **NSIS** (`electron-builder`) | Exécutable Windows autonome (`HELYS-Setup.exe`) sans connexion Internet | Dernière génération Electron supportant officiellement Windows 7/8/10/11 présents dans les hôtels indépendants. |
| **Backend LAN Hub (V2)** | **Node.js ESM (`node:http`, `node:crypto`, `node:fs`)** | Serveur REST + SSE (Server-Sent Events) autonome sur port LAN `17432` | Zéro surcharge framework, démarrage < 200 ms, empreinte RAM < 60 Mo, audit de sécurité transparent, maintenable 10 ans sans dette de dépendances. |
| **Base de données** | **SQLite 3** (via `sql.js` WebAssembly + schéma relationnel `/diyafa/v2/schema.sql`) | Stockage relationnel normalisé 18 tables avec clés étrangères, contraintes CHECK/UNIQUE et triggers append-only | Aucune compilation `node-gyp` / C++ sur les postes clients Windows ; fichier `.sqlite` unique portable, écriture atomique `.tmp` → `rename`, sauvegardes quotidiennes automatiques. |
| **Adaptateur SQL natif (optionnel)** | Interface Repository découplée (`v2/hub/db.js`) | Permet un basculement transparent vers `better-sqlite3` (WAL natif) sur serveur Windows 10/11 dédié | Préserve 100 % des requêtes SQL et transactions sans toucher aux contrôleurs ni aux tests. |
| **Sécurité & Auth** | **`node:crypto`** (`scrypt`, `HMAC-SHA256`, `timingSafeEqual`, `randomBytes`) | Hachage mots de passe salés, jetons Bearer signés avec TTL & révocation, anti-force brute par IP | Cryptographie standard auditée intégrée au cœur de Node.js, zéro dépendance tierce vulnérable. |
| **Temps réel LAN** | **Server-Sent Events (`text/event-stream`)** | Diffusion instantanée des changements (chambres, réservations, paiements, ménage, maintenance) | Fonctionne nativement sur HTTP/1.1 local sans proxy WebSocket complexe, reconnexion automatique navigateur. |
| **Qualité & Tests** | **`node:test`** + **`node:assert/strict`** + **`oxlint`** + **Playwright CLI** | Tests unitaires métier/fiscalité, tests d'intégration HTTP Hub, lint statique, recette navigateur | Exécution complète de toute la suite en < 2 secondes en local et en CI. |

---

## 2. Dépendances Runtime vs Développement

### 2.1 Production (Runtime)
- **Frontend SPA** : `react` (^19.2), `react-dom` (^19.2)
- **Moteur SQLite embarqué** : `sql.js` (^1.17 — binaire WASM local inclus dans le bundle, aucun accès réseau)
- **Standalone LAN Hub (`v2/hub/*`)** : modules natifs Node.js (`node:http`, `node:crypto`, `node:fs`, `node:path`, `node:os`) + `sql.js`

### 2.2 Développement & Build
- **Bundler** : `vite` (^8.2) + `@vitejs/plugin-react` (^6.1)
- **Linter** : `oxlint` (^1.79 — analyse statique ultra-rapide < 500 ms sur `src`, `electron`, `v2`)
- **Packaging Desktop** : `electron` (22.3.27), `electron-builder` (24.13.3), NSIS (`installer.nsi`)

---

## 3. Variables d'Environnement du Hub LAN (`v2/hub`)

| Variable | Défaut | Description |
|---|---|---|
| `HELYS_HUB_HOST` | `0.0.0.0` | Interface réseau d'écoute (LAN interne de l'hôtel) |
| `HELYS_HUB_PORT` | `17432` | Port HTTP/SSE du Hub LAN |
| `HELYS_HUB_DB` | `./data/helys-v2.sqlite` | Chemin du fichier SQLite relationnel sur disque |
| `HELYS_HUB_BACKUP_DIR` | `./data/backups` | Dossier des sauvegardes automatiques horodatées |
| `HELYS_HUB_SECRET` | *(généré aléatoirement et persisté localement si absent)* | Clé HMAC-SHA256 de signature des jetons de session (jamais codée en dur) |
| `HELYS_HUB_TOKEN_TTL_MIN` | `480` (8 heures) | Durée de validité d'un jeton de session utilisateur |

---

## 4. Stratégie d'Évolution V1 → V2 sans Rupture

1. **Coexistence propre** : l'application SPA V1 actuelle continue de fonctionner sur le port `3000` (dev) et en mode Electron autonome.
2. **Migration 1-clic** : le Hub V2 expose un endpoint protégé `POST /api/v2/migrate-v1` (rôle `admin`) ainsi qu'une fonction `importV1HotelData(db, payload)` capable d'importer un export JSON V1 (`diyafa_v9`) dans les 18 tables relationnelles SQLite V2 avec génération automatique des hachages `scrypt`, des allocations de chambres et des folios.
3. **Évolutivité future** : si un groupe multi-hôtels nécessite un déploiement serveur centralisé, la séparation stricte `server.js` ↔ `db.js` ↔ `fiscal.js` permet de porter le repository vers PostgreSQL sans modifier ni le contrat REST ni le moteur fiscal.
