import type { DatabaseSync } from 'node:sqlite';
import { hasColumn, insertAuditLog, withTransaction } from './db-tx.ts';
import { createReservation } from './reservation-service.ts';

export type CsvImportType = 'rooms' | 'profiles' | 'reservations';

const MAX_CSV_BYTES = 2 * 1024 * 1024; // 2 Mo max
const VALID_MEAL_PLANS = new Set(['RO', 'BB', 'HB', 'FB', 'AI']);

export function neutralizeCsvFormula(raw: string): string {
  const trimmed = raw.trim();
  // Conserve les numéros de téléphone internationaux (+213...)
  if (/^\+[0-9 ()-]+$/.test(trimmed)) return trimmed;
  if (/^[=+\-@\t\r]/.test(trimmed)) {
    return `'${trimmed}`;
  }
  return trimmed;
}

export function parseCsvRecords(rawCsv: string): Array<Record<string, string>> {
  const byteLen = Buffer.byteLength(rawCsv, 'utf8');
  if (byteLen > MAX_CSV_BYTES) {
    throw new Error('CSV_TOO_LARGE: le fichier depasse la limite autorisee de 2 Mo.');
  }
  const clean = rawCsv.replace(/^\uFEFF/, '');
  const lines = clean
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (lines.length < 2) return [];

  const headerLine = lines[0];
  const sep = headerLine.split(';').length > headerLine.split(',').length ? ';' : ',';
  const splitLine = (line: string): string[] => {
    const out: string[] = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i += 1;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === sep && !inQuotes) {
        out.push(cur);
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur);
    return out;
  };

  const headers = splitLine(headerLine).map((h) => h.trim().toLowerCase());
  const records: Array<Record<string, string>> = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = splitLine(lines[i]);
    const rec: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) {
      if (headers[c]) {
        rec[headers[c]] = neutralizeCsvFormula(cols[c] ?? '');
      }
    }
    records.push(rec);
  }
  return records;
}

export function getCsvImportTemplate(type: CsvImportType): { filename: string; content: string } {
  if (type === 'rooms') {
    return {
      filename: 'modele-import-chambres.csv',
      content: '\uFEFFroom_number,floor,room_type_code,base_rate_da\r\n401,4,STD,12000\r\n402,4,DLX,18000\r\n',
    };
  }
  if (type === 'profiles') {
    return {
      filename: 'modele-import-profils.csv',
      content: '\uFEFFprofile_type,last_name,first_name,phone,tax_id,rc,nationality\r\nINDIVIDUAL,Benali,Karim,+213550000111,,,DZ\r\nCOMPANY,Atlas SARL,,+21321000222,001616090001,16/00-001,DZ\r\n',
    };
  }
  return {
    filename: 'modele-import-reservations.csv',
    content: '\uFEFFlast_name,first_name,room_type_code,room_number,arrival_date,departure_date,adults,meal_plan_code,rate_da\r\nAmrani,Nadia,STD,,2027-01-10,2027-01-12,2,BB,12000\r\n',
  };
}

export interface CsvImportIssue {
  readonly line: number;
  readonly reason: string;
}

export interface CsvPreviewResult {
  readonly type: CsvImportType;
  readonly totalRows: number;
  readonly validCount: number;
  readonly duplicateCount: number;
  readonly errors: CsvImportIssue[];
  readonly sample: Array<Record<string, string>>;
}

export function previewCsvImport(
  db: DatabaseSync,
  propertyId: number,
  type: CsvImportType,
  rawCsv: string
): CsvPreviewResult {
  const rows = parseCsvRecords(rawCsv);
  const errors: CsvImportIssue[] = [];
  let validCount = 0;
  let duplicateCount = 0;

  if (rows.length === 0) {
    errors.push({ line: 1, reason: 'Fichier CSV vide ou en-tete manquant.' });
    return { type, totalRows: 0, validCount: 0, duplicateCount: 0, errors, sample: [] };
  }

  const seenKeys = new Set<string>();
  const roomTypeRows = db
    .prepare(`SELECT id, UPPER(code) AS code FROM room_types WHERE property_id = ?`)
    .all(propertyId) as Array<{ id: number; code: string }>;
  const rtCodes = new Set(roomTypeRows.map((r) => r.code));

  for (let i = 0; i < rows.length; i++) {
    const line = i + 2;
    const r = rows[i];

    if (type === 'rooms') {
      const num = r.room_number;
      const code = (r.room_type_code ?? '').toUpperCase();
      if (!num) {
        errors.push({ line, reason: 'room_number obligatoire.' });
        continue;
      }
      if (!code || !rtCodes.has(code)) {
        errors.push({ line, reason: `room_type_code inconnu (${code || 'vide'}).` });
        continue;
      }
      const existing = db
        .prepare(`SELECT id FROM rooms WHERE property_id = ? AND room_number = ?`)
        .get(propertyId, num);
      if (existing || seenKeys.has(num)) {
        duplicateCount += 1;
        continue;
      }
      seenKeys.add(num);
      validCount += 1;
    } else if (type === 'profiles') {
      const lastName = r.last_name;
      if (!lastName) {
        errors.push({ line, reason: 'last_name obligatoire.' });
        continue;
      }
      const phone = (r.phone ?? '').trim();
      const taxId = (r.tax_id ?? '').trim();
      const dedupKey = phone ? `P:${phone}` : taxId ? `T:${taxId}` : '';
      let isDup = false;
      if (dedupKey && seenKeys.has(dedupKey)) isDup = true;
      if (!isDup && phone) {
        const hit = db.prepare(`SELECT id FROM profiles WHERE phone = ? LIMIT 1`).get(phone);
        if (hit) isDup = true;
      }
      if (!isDup && taxId) {
        const hit = db.prepare(`SELECT id FROM profiles WHERE tax_id = ? LIMIT 1`).get(taxId);
        if (hit) isDup = true;
      }
      if (isDup) {
        duplicateCount += 1;
        continue;
      }
      if (dedupKey) seenKeys.add(dedupKey);
      validCount += 1;
    } else {
      const lastName = r.last_name;
      const code = (r.room_type_code ?? '').toUpperCase();
      const arr = r.arrival_date;
      const dep = r.departure_date;
      if (!lastName || !code || !/^\d{4}-\d{2}-\d{2}$/.test(arr) || !/^\d{4}-\d{2}-\d{2}$/.test(dep)) {
        errors.push({ line, reason: 'Champs requis invalides (last_name, room_type_code, arrival_date, departure_date).' });
        continue;
      }
      if (!rtCodes.has(code)) {
        errors.push({ line, reason: `room_type_code inconnu (${code}).` });
        continue;
      }
      if (dep <= arr) {
        errors.push({ line, reason: 'departure_date doit etre posterieure a arrival_date.' });
        continue;
      }
      validCount += 1;
    }
  }

  return {
    type,
    totalRows: rows.length,
    validCount,
    duplicateCount,
    errors,
    sample: rows.slice(0, 5),
  };
}

export function commitCsvImport(
  db: DatabaseSync,
  params: {
    readonly propertyId: number;
    readonly type: CsvImportType;
    readonly rawCsv: string;
    readonly actorUserId: number;
  }
) {
  const preview = previewCsvImport(db, params.propertyId, params.type, params.rawCsv);
  if (preview.errors.length > 0) {
    throw new Error(
      `IMPORT_VALIDATION_FAILED: ${preview.errors.length} erreur(s) bloquante(s). Aucune ligne importee.`
    );
  }
  const rows = parseCsvRecords(params.rawCsv);

  return withTransaction(db, () => {
    let insertedCount = 0;
    let skippedDuplicates = 0;
    const rtMap = new Map<string, number>();
    for (const rt of db
      .prepare(`SELECT id, UPPER(code) AS code FROM room_types WHERE property_id = ?`)
      .all(params.propertyId) as Array<{ id: number; code: string }>) {
      rtMap.set(rt.code, rt.id);
    }

    if (params.type === 'rooms') {
      const seen = new Set<string>();
      for (const r of rows) {
        const num = r.room_number;
        const existing = db
          .prepare(`SELECT id FROM rooms WHERE property_id = ? AND room_number = ?`)
          .get(params.propertyId, num);
        if (existing || seen.has(num)) {
          skippedDuplicates += 1;
          continue;
        }
        seen.add(num);
        const rtId = rtMap.get((r.room_type_code ?? '').toUpperCase())!;
        db.prepare(
          `INSERT INTO rooms (property_id, room_number, room_type_id, floor, hk_status, fo_status, is_active)
           VALUES (?, ?, ?, ?, 'CLEAN', 'VACANT', 1)`
        ).run(params.propertyId, num, rtId, r.floor || '1');
        insertedCount += 1;
      }
    } else if (params.type === 'profiles') {
      const hasProfProp = hasColumn(db, 'profiles', 'property_id');
      const seen = new Set<string>();
      for (const r of rows) {
        const phone = (r.phone ?? '').trim();
        const taxId = (r.tax_id ?? '').trim();
        const dedupKey = phone ? `P:${phone}` : taxId ? `T:${taxId}` : '';
        let isDup = Boolean(dedupKey && seen.has(dedupKey));
        if (!isDup && phone && db.prepare(`SELECT id FROM profiles WHERE phone = ? LIMIT 1`).get(phone)) {
          isDup = true;
        }
        if (!isDup && taxId && db.prepare(`SELECT id FROM profiles WHERE tax_id = ? LIMIT 1`).get(taxId)) {
          isDup = true;
        }
        if (isDup) {
          skippedDuplicates += 1;
          continue;
        }
        if (dedupKey) seen.add(dedupKey);
        const pType = r.profile_type?.toUpperCase() === 'COMPANY' ? 'COMPANY' : 'INDIVIDUAL';
        if (hasProfProp) {
          db.prepare(
            `INSERT INTO profiles (property_id, profile_type, last_name, first_name, phone, tax_id, nationality)
             VALUES (?, ?, ?, ?, ?, ?, ?)`
          ).run(params.propertyId, pType, r.last_name, r.first_name || null, phone || null, taxId || null, r.nationality || 'DZ');
        } else {
          db.prepare(
            `INSERT INTO profiles (profile_type, last_name, first_name, phone, tax_id, nationality)
             VALUES (?, ?, ?, ?, ?, ?)`
          ).run(pType, r.last_name, r.first_name || null, phone || null, taxId || null, r.nationality || 'DZ');
        }
        insertedCount += 1;
      }
    } else {
      const hasProfProp = hasColumn(db, 'profiles', 'property_id');
      for (const r of rows) {
        const pIns = hasProfProp
          ? db
              .prepare(`INSERT INTO profiles (property_id, profile_type, last_name, first_name) VALUES (?, 'INDIVIDUAL', ?, ?)`)
              .run(params.propertyId, r.last_name, r.first_name || null)
          : db
              .prepare(`INSERT INTO profiles (profile_type, last_name, first_name) VALUES ('INDIVIDUAL', ?, ?)`)
              .run(r.last_name, r.first_name || null);
        const guestId = Number(pIns.lastInsertRowid);
        const rtId = rtMap.get((r.room_type_code ?? '').toUpperCase())!;
        const rateDa = Number(r.rate_da);
        const created = createReservation(db, {
          propertyId: params.propertyId,
          guestProfileId: guestId,
          arrivalDate: r.arrival_date,
          departureDate: r.departure_date,
          adults: Math.max(1, Number(r.adults || 1)),
          roomTypeId: rtId,
          ratePlanId: 1,
          fixedRateMinor: Number.isFinite(rateDa) && rateDa > 0 ? Math.round(rateDa * 100) : null,
          paymentMethod: 'CASH',
          createdByUserId: params.actorUserId,
        });
        const meal = (r.meal_plan_code || 'RO').toUpperCase();
        if (VALID_MEAL_PLANS.has(meal) && hasColumn(db, 'reservations', 'meal_plan_code')) {
          db.prepare(`UPDATE reservations SET meal_plan_code = ? WHERE id = ?`).run(meal, created.id);
        }
        insertedCount += 1;
      }
    }

    insertAuditLog(db, {
      propertyId: params.propertyId,
      entityType: 'csv_import',
      entityId: params.propertyId,
      action: `CSV_IMPORT_${params.type.toUpperCase()}`,
      userId: params.actorUserId,
      payload: { insertedCount, skippedDuplicates },
    });

    return { ok: true, type: params.type, insertedCount, skippedDuplicates };
  });
}
