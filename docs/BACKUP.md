# Sauvegardes HELYS — exploitation

## 1. Sauvegarde automatique après Night Audit

Si la variable `HELYS_BACKUP_DIR` est définie, chaque Night Audit terminé (`status = COMPLETED`)
déclenche automatiquement une sauvegarde WAL-safe **après le commit** de la clôture :

- fichier produit : `HELYS_BACKUP_DIR/helys-backup-AAAAMMJJTHHMMSSZ.sqlite`
- manifeste associé : `<fichier>.manifest.json` (SHA-256, taille, date métier, dernier maillon
  du grand livre, dernier audit scellé, compteurs de tables)
- mécanisme : `VACUUM INTO` — jamais une copie brute de `.sqlite` + `.sqlite-wal`
- **aucun écrasement** : si le fichier ou le manifeste existe déjà, l'opération échoue avec
  `BACKUP_DESTINATION_EXISTS` et le Night Audit reste scellé (l'erreur est remontée en
  `NIGHT_AUDIT_COMPLETED_BUT_BACKUP_FAILED`).

Exemple de configuration (serveur hôtel) :

```bash
HELYS_BACKUP_DIR=D:\HELYS-BACKUPS
```

Sans `HELYS_BACKUP_DIR`, aucun backup automatique n'est déclenché (comportement neutre).

## 2. Sauvegarde manuelle (script npm)

```bash
npm run backup -- --db data/helys-core-v2.sqlite --out data/backups
```

Sortie JSON : chemin du backup, chemin du manifeste, SHA-256, taille, date métier,
dernier hash du grand livre, dernier hash d'audit.

## 3. Planification OS

### Debian / Ubuntu (cron)

```cron
# Sauvegarde quotidienne à 03:15, base et backups hors du dossier applicatif
15 3 * * * cd /opt/helys && HELYS_DB_PATH=/var/lib/helys/helys-core-v2.sqlite \
  /usr/bin/node --no-warnings infra/db/backup-service.ts \
  --db /var/lib/helys/helys-core-v2.sqlite \
  --out /var/backups/helys >> /var/log/helys-backup.log 2>&1
```

Le nom de fichier étant horodaté, chaque exécution crée un nouveau fichier : aucune
rotation destructive n'est nécessaire. Prévoir une purge des fichiers de plus de 30 jours
et une copie hors site.

### Windows (Task Scheduler)

```powershell
schtasks /Create /TN "HELYS Backup" /SC DAILY /ST 03:15 /RL HIGHEST /F `
  /TR "cmd /c cd /d C:\HELYS-CODE && node --no-warnings infra\db\backup-service.ts --db data\helys-core-v2.sqlite --out D:\HELYS-BACKUPS >> C:\HELYS-CODE\data\backup.log 2>&1"
```

## 4. Restauration

1. Arrêter le serveur HELYS.
2. Vérifier le SHA-256 du fichier avec la valeur `backup_sha256` du manifeste.
3. Remplacer la base courante par le fichier de sauvegarde (supprimer aussi `-wal` et `-shm`).
4. Redémarrer et vérifier `PRAGMA integrity_check` = `ok`.

Le fichier de sauvegarde est autonome : il ne dépend ni du WAL ni du SHM d'origine.
