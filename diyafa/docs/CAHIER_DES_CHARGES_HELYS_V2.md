# CAHIER DES CHARGES FONCTIONNEL ET TECHNIQUE — HELYS PMS V2

**Projet :** HELYS — Système Intégré de Gestion Hôtelière (*Hôtellerie · Exploitation · Logistique · Yield · System*)  
**Version cible :** 2.0 (Architecture Hybride Locale — Hub LAN SQLite + Postes Desktop & Compagnon Mobile Wi-Fi)  
**Marché cible :** Hôtels indépendants, résidences hôtelières et petits groupes hôteliers en Algérie (1★ à 5★, 10 à 150 chambres)  
**Statut :** Document de référence officiel (Produit, Conformité, Ingénierie et Recette)

---

## 1. Objet, Contexte et Objectifs Stratégiques

### 1.1 Contexte métier
Les établissements hôteliers algériens font face à quatre contraintes opérationnelles majeures que les PMS SaaS internationaux ne résolvent pas correctement :
1. **Connectivité Internet intermittente** : une réception ne peut jamais s'arrêter lors d'une coupure fibre ou 4G.
2. **Exigences fiscales et réglementaires algériennes spécifiques** : mentions légales obligatoires sur facture (Décret exécutif 05-468), barème progressif 2026 du droit de timbre sur les paiements en espèces (Loi de Finances 2025 / Code du Timbre), justification bancaire obligatoire des chèques et virements, déclaration des clients étrangers sous 24 heures (Loi 08-11 art. 29), note statistique mensuelle Tourisme (Loi 99-01 art. 58), registre des réclamations (Loi 99-01 art. 67) et export comptable SCF (PC Compta / Sage).
3. **Confidentialité et souveraineté des données** : les pièces d'identité des clients (CIN, passeports) et le chiffre d'affaires doivent rester hébergés localement dans l'établissement (conformité Loi 18-07 et Loi 25-11).
4. **Coût de possession maîtrisé** : absence de facturation en devises indexée au nombre de chambres, prise en main rapide par des équipes bilingues / trilingues (Français, Arabe RTL, Anglais).

### 1.2 Objectifs de HELYS V2
- **Zéro dépendance Cloud** : exploitation complète 100 % locale, avec synchronisation temps réel sur le réseau Wi-Fi / Ethernet interne de l'hôtel via un **Hub LAN autoritaire**.
- **Intégrité financière absolue** : séparation stricte entre *Chiffre d'affaires réalisé* (nuitées et prestations consommées) et *Trésorerie / Caisse* (encaissements réels), paiements idempotents, contre-passations non destructives, numérotation séquentielle protégée des factures et journal d'audit inaltérable (*append-only*).
- **Expérience multi-rôles sécurisée** : cloisonnement strict des droits (la réception, le ménage et la maintenance n'accèdent jamais au chiffre d'affaires global ni aux rapports G50).

---

## 2. Périmètre Fonctionnel Détaillé

### 2.1 Paramétrage de l'établissement et Inventaire
- **Assistant de démarrage (Wizard)** : création multi-établissements sans aucune donnée codée en dur (nombre d'étoiles 1★ à 5★, étages, chambres par étage, types de chambres, tarifs de base TTC, taxes).
- **Identité juridique et fiscale** : Raison sociale FR/AR, adresse FR/AR, téléphone, email, logo, **RC**, **NIF**, **NIS**, **AI (Article d'Imposition)** affichés automatiquement sur tous les documents imprimables.
- **Inventaire physique** : gestion des étages, types de chambres (Standard, Lits jumeaux, Triple, Familiale, Deluxe, Suite, Suite présidentielle, chambres personnel/dépôt hors vente), états de propreté (`ready`, `inspected`, `dirty`, `cleaning`, `ooo`), tarifs week-end / saisonniers / personne seule.

### 2.2 Réception, Planning et Cycle de Séjour
- **Planning visuel multi-jours** : grille chambres × dates avec détection instantanée des disponibilités et prévention atomique du surbooking au niveau base de données (`room_allocations`).
- **Machine d'états du séjour** : `option` → `confirmed` → `checked_in` → `checked_out`, ainsi que `cancelled` et `no_show`.
- **Transitions contrôlées** :
  - Impossible de faire un *Check-in* sur une chambre hors service (`ooo`) ou déjà occupée.
  - Impossible de supprimer un séjour en cours (`checked_in`) ou lié à une journée de caisse clôturée.
  - Le *Check-out* bascule automatiquement la chambre en état `dirty` et génère une tâche de ménage prioritaire.
- **Fiches clients, doublons et historique** : détection des doublons (téléphone, n° pièce d'identité, nom), fusion guidée sans perte d'historique, journal chronologique (*timeline*) de chaque séjour, saisie différée horodatée en cas de coupure de courant (secours papier).
- **Groupes et Comptes Sociétés / Agences** : gestion des conventions d'entreprises (NIF, RC, remise contractuelle, conditions de paiement 30j/60j) et facturation dédiée.

### 2.3 Facturation, Folios et Encaissements
- **Folio détaillé par séjour** : hébergement (tarif nuit par nuit), pension (`RO`, `BB`, `HB`, `FB`), extras / consommations restaurant, frais early check-in / late check-out, remises (% ou montant fixe avec motif tracé).
- **Extraction fiscale TTC** : calcul transparent `HT`, `TVA` (9 % / 19 % ou exonération séjour), `Taxe de séjour` (par nuit et par personne) et `Droit de timbre espèces`.
- **Paiements sécurisés** :
  - Modes supportés : Espèces (`cash`), Carte CIB / Edahabia / TPE (`card`), Chèque (`cheque`), Virement (`transfer`), Autre (`other`).
  - **Idempotence** : chaque encaissement porte une clé unique (`idempotency_key`) empêchant tout double encaissement lors d'un double-clic ou d'une coupure réseau.
  - **Référence bancaire obligatoire** : tout paiement par chèque ou virement exige un numéro de pièce (`bank_ref`) à la saisie UI, à l'API et en contrainte SQL.
  - **Contre-passation comptable** : aucune suppression destructive d'un encaissement sur journée clôturée ; écriture négative traçable avec motif obligatoire et blocage de double contre-passation.
- **Factures, Reçus et Proformas** :
  - Numérotation séquentielle permanente (`FAC-YYYY-NNNN`) attribuée de façon atomique lors de l'émission.
  - Compteur d'impressions (`print_count`) affichant la mention `ORIGINAL` à la 1ʳᵉ édition et `COPIE #N` aux rééditions.

### 2.4 Caisse et Clôture Journalière
- **Suivi caisse réel** : ouverture de caisse (fond initial), mouvements manuels (entrées/dépenses catégorisées fixes/variables), encaissements séjours et restaurant.
- **Solde théorique espèces strict** : calculé exclusivement sur les flux espèces (excluant carte/TPE, chèque et virement).
- **Clôture journalière irréversible** : comptage réel, calcul d'écart de caisse, verrouillage définitif de la date contre toute modification ou saisie rétroactive.

### 2.5 Exploitation : Gouvernance, Maintenance, Restaurant et Compagnon Mobile
- **Gouvernance (Housekeeping)** : liste des chambres à nettoyer / inspecter, priorités départs/arrivées du jour, changement d'état temps réel.
- **Maintenance** : tickets par catégorie (plomberie, électricité, climatisation, équipement) et priorité (`low`, `normal`, `urgent`), option blocage chambre (`ooo`) synchronisée automatiquement avec la réception.
- **Restaurant / F&B** : plan de tables, tickets ouverts, encaissement direct ou imputation directe sur la chambre d'un client en maison (`checked_in`) avec protection contre la double facturation.
- **Compagnon Mobile Wi-Fi** : vue tactile dédiée aux équipes d'étage et maintenance via navigateur smartphone sur le Wi-Fi local — **zéro tarif, zéro chiffre d'affaires, zéro donnée financière exposée**.
- **Mode Formation (Bac à sable)** : environnement isolé sur un hôtel fictif permettant de former le personnel sans jamais altérer la base de production.

---

## 3. Exigences de Conformité Légale et Fiscale Algérienne

| Domaine | Référence légale | Exigence implémentée dans HELYS V2 |
|---|---|---|
| **Mentions sur factures** | Décret exécutif 05-468 & Loi 99-01 art. 59 | Affichage obligatoire de RC, NIF, NIS, AI, dénomination, adresse, n° séquentiel `FAC-YYYY-NNNN` et mention `ORIGINAL` / `COPIE`. |
| **Droit de timbre espèces** | LF 2025 / Code du Timbre 2026 | Barème automatique 3 tranches **espèces uniquement** : `< 300 DA` = 0 DA · `300 – 30 000 DA` = 1 % (min 5 DA) · `30 001 – 100 000 DA` = 1,5 % · `> 100 000 DA` = 2 %. Exonération totale CIB/TPE/Chèque/Virement. |
| **Justification bancaire** | Code des Procédures Fiscales | Saisie obligatoire du numéro de chèque ou référence de virement (protection contre l'amende fiscale de 2 000 DA). |
| **Déclaration G50 & SCF** | DGI / Système Comptable Financier | Synthèse mensuelle (CA HT, TVA collectée `4457`, Taxe de séjour `447`, Droit de timbre espèces `4458`, Total à payer) + export CSV équilibré (`Débit = Crédit`) **PC Compta** et **Sage** avec comptes SCF (`411000`, `706000`, `445700`, `447000`, `445800`, `530000`, `512000`). |
| **Fiche Police & Étrangers 24h** | Loi 08-11 art. 29 | Impression fiches individuelles, registre police périodique, compteur de délai 24h pour tout occupant étranger avec alertes (`ok`, `soon` ≤ 6h, `overdue`) et suivi de dépôt (Police / Gendarmerie / APC + référence). |
| **Statistiques Tourisme** | Loi 99-01 art. 58 | Note statistique mensuelle (arrivées, clients nationaux/étrangers, nuitées chambres/personnes, durée moyenne par nationalité) + historique des dépôts. |
| **Registre des réclamations** | Loi 99-01 art. 67 & Décret 19-158 | Registre numérique opérationnel horodaté avec renvoi optionnel au registre papier coté et paraphé. |
| **Protection des données** | Loi 18-07 & Loi 25-11 | Hébergement 100 % local, diagnostic technique anonymisé sans aucune donnée personnelle client, journal d'audit inaltérable et verrouillage automatique de session. |

---

## 4. Matrice des Rôles et Habilitations (RBAC)

| Capacité / Module | Propriétaire (`admin`) | Gérant (`manager`) | Réception (`reception`) | Comptable (`accountant`) | Gouvernante (`housekeeping`) | Maintenance (`maintenance`) | Restaurant (`restaurant`) |
|---|:---:|:---:|:---:|:---:|:---:|:---:|:---:|
| Tableau de bord direction / CA / Bénéfice | Oui | Oui | **Non** | Oui | **Non** | **Non** | **Non** |
| Planning, Réservations, Check-in / Check-out | Oui | Oui | Oui | Lecture | **Non** | **Non** | **Non** |
| Facturation, Encaissements, Contre-passations | Oui | Oui | Oui | Oui | **Non** | **Non** | **Non** |
| Caisse du jour & Clôture journalière | Oui | Oui | Oui (jour) | Oui | **Non** | **Non** | **Non** |
| Rapports TVA, G50 & Exports PC Compta / Sage | Oui | Oui | **Non** | Oui | **Non** | **Non** | **Non** |
| Fiches Police, Étrangers 24h, Réclamations | Oui | Oui | Oui | Lecture | **Non** | **Non** | **Non** |
| Gouvernance / État propreté des chambres | Oui | Oui | Oui | **Non** | Oui | **Non** | **Non** |
| Tickets Maintenance & Blocage OOO | Oui | Oui | Signalement | **Non** | Signalement | Oui | **Non** |
| Restaurant / Tables / Imputation chambre | Oui | Oui | Lecture | **Non** | **Non** | **Non** | Oui |
| Paramètres hôtel, Tarifs, Utilisateurs, Audit | Oui | Lecture | **Non** | Lecture | **Non** | **Non** | **Non** |

---

## 5. Exigences Non-Fonctionnelles et Critères de Recette

1. **Disponibilité & Résilience hors-ligne** : fonctionnement intégral sans accès Internet ; écriture atomique sur disque (fichier temporaire + renommage atomique) protégeant la base SQLite contre les coupures électriques.
2. **Sécurité & Contrôle d'accès** :
   - Mots de passe hachés individuellement par `scrypt` avec sel aléatoire (jamais stockés en clair en V2).
   - Jetons de session signés HMAC-SHA256 à durée limitée et révocables au logout, vérification en temps constant (`timingSafeEqual`).
   - Limitation anti-force brute par IP (blocage temporaire HTTP `429` après échecs répétés).
   - Requêtes SQL 100 % paramétrées, échappement HTML sur tous les documents imprimés et neutralisation des formules CSV (`=`, `+`, `-`, `@`).
   - Table `audit_logs` strictement *append-only* verrouillée par triggers SQLite (`BEFORE UPDATE` / `BEFORE DELETE` → `RAISE(ABORT)`).
3. **Concurrence & Synchronisation LAN** :
   - Prévention atomique du double-booking par contrainte `UNIQUE(room_id, stay_date)` sur `room_allocations`.
   - Verrouillage optimiste (`version` / `If-Match` / `X-Helys-Rev`) renvoyant HTTP `409 Conflict` en cas de modification concurrente.
   - Bandeau rouge explicite en mode poste client dès perte de connexion avec le Hub LAN.
4. **Performance** : temps de réponse API LAN < 50 ms sur 10 postes simultanés ; export G50/SCF d'un mois complet < 300 ms.
5. **Multilingue & Accessibilité** : support natif Français, Arabe (mise en page RTL complète) et Anglais, tailles de police adaptatives (`md`/`xl`) et mode nuit.
6. **Critères d'acceptation (Recette)** : 100 % des suites de tests automatisés unitaires et d'intégration passantes (0 erreur lint, 0 échec fiscal, 0 faille RBAC, 0 corruption après redémarrage du Hub).
