# Diyafa — Gestion hôtelière

Logiciel PMS pour hôtels. Français / arabe / anglais. Données sur l’ordinateur (pas d’abonnement).

## Windows 7, 8, 10 et 11

Diyafa tourne sur :

- **Windows 7** SP1 — 32 bits et 64 bits (Starter, Home, Pro, Ultimate…)
- **Windows 8 et 8.1** — 32 bits et 64 bits
- **Windows 10** — 32 bits et 64 bits (toutes les mises à jour)
- **Windows 11** — 64 bits (toutes les versions)

Il n’utilise pas Internet Explorer. L’installateur emporte Chromium 108 (Electron 22), donc le même programme marche sur les vieux et les nouveaux PC.

**Windows 7 :** installez le Service Pack 1 si ce n’est pas déjà fait.

### Installateur Windows

```bash
npm install
npm run build:win
```

Fichiers créés dans `release/` :

- `Diyafa-Setup-1.0.0-x64.exe` — Windows 64 bits (7 / 8 / 10 / 11)
- `Diyafa-Setup-1.0.0-ia32.exe` — Windows 32 bits (7 / 8 / 10)

Double-cliquez l’installateur, puis ouvrez **Diyafa** sur le bureau.

## Mac

Diyafa tourne sur :

- **Mac Intel** (iMac, MacBook Pro/Air avec processeur Intel)
- **Mac avec puce Apple** (M1, M2, M3, M4)

À partir de **macOS 10.13** (High Sierra) : Mojave, Catalina, Big Sur, Monterey, Ventura, Sonoma, Sequoia.

```bash
npm install
npm run build:mac
```

Fichiers dans `release/` :

- `Diyafa-1.0.0-mac-x64.dmg` — Mac Intel
- `Diyafa-1.0.0-mac-arm64.dmg` — Mac M1 / M2 / M3 / M4

Ouvrez le fichier `.dmg`, glissez **Diyafa** dans Applications, puis lancez-le.

Windows + Mac d’un coup : `npm run build:desktop`

## Aperçu (développement)

```bash
cd diyafa
npm install
npm run dev
```

Fenêtre de droite dans Arena, ou http://localhost:5173 — rien d’autre à installer.

## Fenêtre bureau (test)

1. `npm run dev`
2. Autre terminal : `npm run desktop`

## Fonctions

- Tableau de bord, réception, planning (disponibilité par jour)
- Réservations, groupes, chambres, clients
- Reçus et factures (logo de l’hôtel)
- Caisse, TVA et taxe de séjour de l’hôtel
- Sauvegarde JSON (bouton en haut)

Sur Windows / Mac, les données sont dans un fichier sur le disque (et une copie dans le navigateur). Pensez aussi à **Sauvegarder** souvent.
