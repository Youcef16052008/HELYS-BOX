# ARCHITECTURE LOGICIELLE COMPLÈTE — HELYS PMS V2

**Document :** Architecture Système, Réseau, Données, Sécurité et Contrat API  
**Références liées :** `docs/CAHIER_DES_CHARGES_HELYS_V2.md`, `docs/TECH_STACK_HELYS_V2.md`, `v2/schema.sql`, `v2/hub/*`

---

## 1. Topologie Réseau Locale (Zéro Cloud)

```text
                       ┌───────────────────────────────────────────────┐
                       │         RÉSEAU LOCAL HÔTEL (LAN / Wi-Fi)      │
                       │               192.168.x.x (Hors Internet)     │
                       └───────────────────────┬───────────────────────┘
                                               │
           ┌───────────────────────────────────┼────────────────────────────────────┐
           │                                   │                                    │
           ▼                                   ▼                                    ▼
┌─────────────────────────┐       ┌─────────────────────────┐        ┌──────────────────────────┐
│  PC PRINCIPAL (HUB)     │       │ POSTES CLIENTS LAN      │        │ COMPAGNON MOBILE Wi-Fi   │
│  ─────────────────────  │       │ (Réception 2, Direction,│        │ (Gouvernante, Maintenance│
│  HELYS Hub API (:17432) │◄─────►│  Comptable, Restaurant) │        │  sur smartphone local)   │
│  ├─ REST JSON /api/v2/* │ HTTP  │  ├─ SPA React           │  HTTP  │  ├─ Vue tactile /?mobile │
│  ├─ SSE /api/v2/events  │ + SSE │  ├─ Bandeau rouge si    │ + SSE  │  ├─ Zéro CA / Zéro tarif │
│  ├─ Auth + RBAC + Audit │       │  │  Hub déconnecté      │        │  └─ Tâches ménage/pannes │
│  └─ SQLite Relationnel  │       │  └─ Verrouillage opt.   │        └──────────────────────────┘
│     (helys-v2.sqlite)   │       └─────────────────────────┘
│     + Backups atomiques │
└─────────────────────────┘
```

### Principes architecturaux clés
1. **Source de vérité unique (Authoritative Hub)** : le PC Principal exécute le serveur `v2/hub` qui arbitre toutes les écritures concurrentes (allocations de chambres, numérotation des factures, paiements idempotents, clôture de caisse).
2. **Diffusion temps réel (SSE)** : toute mutation réussie émet un événement typé (`reservation.changed`, `room.changed`, `payment.recorded`, `housekeeping.changed`, `maintenance.changed`, `cash.closed`) vers tous les postes connectés via `GET /api/v2/events`.
3. **Tolérance aux coupures** :
   - Sur le Hub : persistance atomique (`writeFileSync` sur `.sqlite.tmp` puis `renameSync` sur `.sqlite`) + sauvegarde quotidienne dans `data/backups/`.
   - Sur les postes clients : détection immédiate de perte de lien Hub et affichage du bandeau rouge *« Déconnecté du Hub — Mode lecture seule »* pour prévenir les conflits silencieux.

---

## 2. Architecture Interne en Couches du Hub (`diyafa/v2/hub/`)

```text
diyafa/v2/
├── schema.sql          # DDL SQLite 3 (18 tables, FK, CHECK, UNIQUE, triggers append-only)
└── hub/
    ├── index.js        # Point d'entrée CLI (IPs LAN, arrêt propre SIGINT/SIGTERM + flush)
    ├── server.js       # Routeur HTTP REST + SSE, CORS local, limite taille corps, gestion erreurs
    ├── security.js     # Hachage scrypt, tokens HMAC-SHA256 + révocation, rate-limit IP, RBAC 7 rôles
    ├── fiscal.js       # Moteur fiscal algérien 2026 (Timbre 3 tranches, Folio TTC/HT/TVA, G50, SCF CSV)
    └── db.js           # Couche Repository SQLite (requêtes paramétrées, transactions, backup, migration V1)
```

### Séparation stricte des responsabilités
- **`server.js` (Transport & Orchestration)** : parse les requêtes JSON (plafonnées à 2 Mo), applique le rate-limiting, vérifie le Bearer Token, contrôle la permission RBAC avant tout accès métier, orchestre les transactions SQL et diffuse les événements SSE.
- **`security.js` (Frontière de confiance)** : aucune logique métier ; garantit le hachage `scrypt(password, salt)` avec comparaison `timingSafeEqual`, la signature/vérification/révocation des jetons, la validation des formats (dates ISO, montants positifs finis, énumérations) et la matrice RBAC.
- **`fiscal.js` (Cœur fiscal pur, sans I/O)** : calcul déterministe du droit de timbre DZ 2026 (`< 300 DA`, `1% min 5 DA`, `1,5%`, `2%`), décomposition TTC (`HT` + `TVA` + `Taxe de séjour`), synthèse mensuelle `G50` et génération des journaux équilibrés (`Débit = Crédit`) **PC Compta** et **Sage** avec neutralisation d'injection de formules CSV.
- **`db.js` (Persistance & Intégrité)** : exécute `schema.sql`, active `PRAGMA foreign_keys = ON`, sérialise les transactions et flushes atomiques sur disque, garantit qu'aucune requête n'interpole de données utilisateur dans le SQL.

---

## 3. Modèle Relationnel & Invariants Base de Données (`v2/schema.sql`)

```text
hotels (1) ──┬── (N) users
             ├── (N) floors ── (N) rooms ◄── (N) room_types
             ├── (N) corporate_accounts
             ├── (N) guests
             ├── (N) cash_shifts (UNIQUE hotel_id, shift_date)
             ├── (N) reservations ──┬── (N) room_allocations (UNIQUE room_id, stay_date)
             │                      ├── (1) folios ──┬── (N) folio_lines
             │                      │                ├── (N) payments (UNIQUE idempotency_key)
             │                      │                └── (N) invoices (UNIQUE invoice_no)
             │                      └── (0..1) foreigner_declarations
             ├── (N) housekeeping_tasks
             ├── (N) maintenance_tickets
             ├── (N) complaints
             └── (N) audit_logs [APPEND-ONLY via triggers BEFORE UPDATE / BEFORE DELETE]
```

### Invariants garantis au niveau moteur SQLite
1. **Anti-surbooking atomique** : à la création ou modification d'une réservation active (`option`, `confirmed`, `checked_in`), chaque nuit `(room_id, stay_date)` est insérée dans `room_allocations`. La contrainte `UNIQUE(room_id, stay_date)` rejette toute collision concurrente par `409 Conflict` avec rollback complet.
2. **Idempotence des paiements** : `payments.idempotency_key` est `UNIQUE`. Un renvoi réseau avec la même clé retourne le paiement déjà enregistré (`200 OK`, `replayed: true`) sans créer de doublon comptable.
3. **Référence bancaire obligatoire** : contrainte SQL `CHECK (method NOT IN ('cheque', 'transfer') OR length(trim(bank_ref)) > 0)` doublée par une validation API explicite (`400 Bad Request`).
4. **Immutabilité des journées clôturées** : avant tout encaissement ou contre-passation, le Hub vérifie qu'aucune ligne `cash_shifts(status = 'closed')` n'existe pour `pay_date` (sinon `409 Conflict`).
5. **Numérotation séquentielle des factures** : incrément atomique de `hotels.invoice_seq` dans la même transaction que l'insertion dans `invoices` (`FAC-YYYY-NNNN`). Une réédition incrémente `print_count` sans jamais altérer `invoice_no` ni les montants figés.
6. **Journal d'audit inviolable** : les triggers `trg_audit_logs_no_update` et `trg_audit_logs_no_delete` interdisent toute altération ou suppression dans `audit_logs`.

---

## 4. Contrat API REST & Temps Réel (`/api/v2/*`)

| Méthode & Route | Auth / Rôle | Description & Garanties |
|---|---|---|
| `GET /api/v2/health` | Public (LAN) | État du Hub, version, statut SQLite, nombre de clients SSE. |
| `POST /api/v2/bootstrap` | Public uniquement si base vide | Initialise l'hôtel, les types de chambres, les chambres et le compte `admin` (renvoie `409` si déjà initialisé). |
| `POST /api/v2/auth/login` | Public (rate-limité) | Authentifie via `scrypt`, renvoie un jeton Bearer signé + profil utilisateur. |
| `POST /api/v2/auth/logout` | Authentifié | Révoque immédiatement le jeton courant et journalise la déconnexion. |
| `GET /api/v2/auth/me` | Authentifié | Retourne l'utilisateur connecté et ses permissions RBAC. |
| `GET /api/v2/hotel` / `PATCH /api/v2/hotel` | Auth / `admin` pour PATCH | Lecture/mise à jour identité hôtel (`rc`, `nif`, `nis`, `ai`, taxes, mode timbre `dz2026`). |
| `GET /api/v2/rooms` / `PATCH /api/v2/rooms/:id` | Auth / `housekeeping`/`reception`/`admin` | Inventaire chambres et mise à jour d'état (`ready`, `inspected`, `dirty`, `cleaning`, `ooo`). |
| `GET /api/v2/guests` / `POST /api/v2/guests` | `reception`/`manager`/`admin`/`accountant` | Annuaire clients, création/mise à jour. |
| `GET /api/v2/reservations` / `POST /api/v2/reservations` | `reception`/`manager`/`admin` (lecture `accountant`) | Liste séjours + création atomique avec allocation anti-surbooking (`409` si conflit) + folio auto-créé. |
| `PATCH /api/v2/reservations/:id` | `reception`/`manager`/`admin` | Modification avec verrouillage optimiste (`version`, renvoie `409` si version obsolète) et ré-allocation des nuits. |
| `POST /api/v2/reservations/:id/checkin` | `reception`/`manager`/`admin` | Vérifie chambre ≠ `ooo` et non occupée, passe en `checked_in`. |
| `POST /api/v2/reservations/:id/checkout` | `reception`/`manager`/`admin` | Passe en `checked_out`, libère les nuits futures, marque la chambre `dirty` + crée une tâche ménage. |
| `GET /api/v2/reservations/:id/folio` | `billing` (`reception`/`accountant`/`manager`/`admin`) | Calcul autoritaire serveur : hébergement, extras, remises, HT/TVA/Taxe de séjour, **Timbre DZ 2026**, payé et reste dû. |
| `POST /api/v2/reservations/:id/charges` | `billing` | Ajoute une prestation / extra au folio (`folio_lines`). |
| `POST /api/v2/reservations/:id/payments` | `billing` | Encaissement idempotent (`idempotencyKey`), bloque journée clôturée (`409`) et chèque/virement sans `bankRef` (`400`). |
| `POST /api/v2/reservations/:id/payments/:payId/reverse` | `billing` | Contre-passation non destructive avec motif obligatoire ; bloque double contre-passation (`409`). |
| `POST /api/v2/reservations/:id/invoice` | `billing` | Émet `FAC-YYYY-NNNN` (1ʳᵉ fois) ou incrémente `print_count` (`COPIE #N`) avec snapshot fiscal figé. |
| `POST /api/v2/reservations/:id/foreign-declaration` | `reception`/`manager`/`admin` | Enregistre le dépôt Police / Gendarmerie / APC (Loi 08-11 art. 29). |
| `GET/POST/PATCH /api/v2/housekeeping` | `housekeeping`/`reception`/`manager`/`admin` | Gestion des tâches ménage (zéro donnée financière). |
| `GET/POST/PATCH /api/v2/maintenance` | `maintenance`/`housekeeping`/`reception`/`manager`/`admin` | Tickets maintenance + bascule automatique `ooo` si `blocksRoom = true`. |
| `GET/POST/PATCH /api/v2/complaints` | `reception`/`manager`/`admin` | Registre des réclamations clients (Loi 99-01 art. 67). |
| `POST /api/v2/cash/close` | `reception`/`accountant`/`manager`/`admin` | Clôture journalière caisse espèces (calcul théorique espèces uniquement, écart, verrouillage de la date). |
| `GET /api/v2/reports/g50?from=&to=` | `seeCa` (`admin`/`manager`/`accountant`) | Synthèse fiscale mensuelle G50 (CA HT/TTC, TVA, Taxe séjour, Timbre espèces, total taxes). |
| `GET /api/v2/reports/accounting?from=&to=&format=` | `seeCa` | Journal SCF équilibré (`json`, `pccompta` CSV, ou `sage` CSV). |
| `GET /api/v2/audit` | `admin`/`manager`/`accountant` | Consultation filtrée du journal d'audit append-only. |
| `POST /api/v2/migrate-v1` | `admin` | Importe un export JSON V1 (`diyafa_v9`) dans les tables relationnelles V2. |
| `GET /api/v2/events` | Authentifié | Flux temps réel Server-Sent Events (SSE) pour synchronisation LAN instantanée. |

---

## 5. Sécurité de Bout en Bout (Défense en Profondeur)

1. **Aucune confiance implicite au client** : chaque route recalcule les totaux côté serveur, vérifie le rôle RBAC dans `security.js` et ne s'appuie jamais sur un rôle envoyé dans le corps JSON.
2. **Isolation financière mobile/étage** : les rôles `housekeeping` et `maintenance` reçoivent `403 Forbidden` sur `/folio`, `/payments`, `/reports/g50`, `/reports/accounting` et `/audit`.
3. **Protection contre les abus LAN** : rate-limiting par IP sur `/auth/login`, plafond strict de taille de payload (`2 Mo`), en-têtes de sécurité (`X-Content-Type-Options: nosniff`, `Cache-Control: no-store` sur les réponses API), aucune exécution dynamique SQL.
4. **Sauvegarde & reprise après sinistre** : chaque écriture critique persiste atomiquement sur disque et le Hub expose `POST /api/v2/backup` (`admin`) permettant de déclencher un instantané `.sqlite` horodaté à la demande.
