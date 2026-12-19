import type { DatabaseSync } from 'node:sqlite';
import { addDaysYmd } from '../../core/inventory/availability-and-pricing.ts';
import { nowAlgiersIso } from '../../core/operations/fsm.ts';
import { createRoomBlock } from '../inventory/availability-service.ts';
import { getCurrentBusinessDate, hasTable, insertAuditLog, withTransaction } from '../inventory/db-tx.ts';

export type ComplaintCategory = 'CLEANLINESS' | 'MAINTENANCE' | 'NOISE' | 'BILLING' | 'SERVICE' | 'OTHER';
export type ComplaintSeverity = 'LOW' | 'MEDIUM' | 'CRITICAL';
export type ComplaintStatus = 'OPEN' | 'IN_PROGRESS' | 'RESOLVED';

const VALID_CATEGORIES = new Set<ComplaintCategory>([
  'CLEANLINESS',
  'MAINTENANCE',
  'NOISE',
  'BILLING',
  'SERVICE',
  'OTHER',
]);
const VALID_SEVERITIES = new Set<ComplaintSeverity>(['LOW', 'MEDIUM', 'CRITICAL']);
const VALID_STATUSES = new Set<ComplaintStatus>(['OPEN', 'IN_PROGRESS', 'RESOLVED']);

export interface GuestComplaintRecord {
  readonly id: number;
  readonly propertyId: number;
  readonly complaintNo: string;
  readonly businessDate: string;
  readonly reservationId: number | null;
  readonly roomId: number | null;
  readonly roomNumber: string | null;
  readonly guestName: string;
  readonly category: ComplaintCategory;
  readonly severity: ComplaintSeverity;
  readonly description: string;
  readonly assignedToRole: string | null;
  readonly status: ComplaintStatus;
  readonly resolutionNote: string | null;
  readonly linkedOooBlockId: number | null;
  readonly createdBy: number;
  readonly createdAt: string;
  readonly resolvedAt: string | null;
  readonly resolvedBy: number | null;
}

interface RawComplaintRow {
  id: number;
  property_id: number;
  complaint_no: string;
  business_date: string;
  reservation_id: number | null;
  room_id: number | null;
  room_number: string | null;
  guest_name: string;
  category: ComplaintCategory;
  severity: ComplaintSeverity;
  description: string;
  assigned_to_role: string | null;
  status: ComplaintStatus;
  resolution_note: string | null;
  linked_ooo_block_id: number | null;
  created_by: number;
  created_at: string;
  resolved_at: string | null;
  resolved_by: number | null;
}

function mapComplaint(r: RawComplaintRow): GuestComplaintRecord {
  return {
    id: r.id,
    propertyId: r.property_id,
    complaintNo: r.complaint_no,
    businessDate: r.business_date,
    reservationId: r.reservation_id,
    roomId: r.room_id,
    roomNumber: r.room_number,
    guestName: r.guest_name,
    category: r.category,
    severity: r.severity,
    description: r.description,
    assignedToRole: r.assigned_to_role,
    status: r.status,
    resolutionNote: r.resolution_note,
    linkedOooBlockId: r.linked_ooo_block_id,
    createdBy: r.created_by,
    createdAt: r.created_at,
    resolvedAt: r.resolved_at,
    resolvedBy: r.resolved_by,
  };
}

function nextComplaintNo(db: DatabaseSync, businessDate: string): string {
  const year = businessDate.slice(0, 4);
  const prefix = `REC-${year}-`;
  const row = db
    .prepare(
      `SELECT complaint_no FROM guest_complaints
       WHERE complaint_no LIKE ?
       ORDER BY id DESC LIMIT 1`
    )
    .get(`${prefix}%`) as { complaint_no: string } | undefined;
  const prevSeq = row ? Number(row.complaint_no.slice(prefix.length)) || 0 : 0;
  return `${prefix}${String(prevSeq + 1).padStart(4, '0')}`;
}

export function listComplaints(
  db: DatabaseSync,
  params: { readonly propertyId: number; readonly month?: string; readonly status?: string }
): GuestComplaintRecord[] {
  if (!hasTable(db, 'guest_complaints')) return [];
  let where = 'c.property_id = ?';
  const args: Array<string | number> = [params.propertyId];
  if (params.month && /^\d{4}-\d{2}$/.test(params.month)) {
    where += ' AND c.business_date LIKE ?';
    args.push(`${params.month}-%`);
  }
  if (params.status && VALID_STATUSES.has(params.status.toUpperCase() as ComplaintStatus)) {
    where += ' AND c.status = ?';
    args.push(params.status.toUpperCase());
  }

  const rows = db
    .prepare(
      `SELECT c.id, c.property_id, c.complaint_no, c.business_date, c.reservation_id,
              c.room_id, rm.room_number, c.guest_name, c.category, c.severity,
              c.description, c.assigned_to_role, c.status, c.resolution_note,
              c.linked_ooo_block_id, c.created_by, c.created_at, c.resolved_at, c.resolved_by
       FROM guest_complaints c
       LEFT JOIN rooms rm ON rm.id = c.room_id
       WHERE ${where}
       ORDER BY c.id DESC`
    )
    .all(...args) as unknown as RawComplaintRow[];

  return rows.map(mapComplaint);
}

export function createComplaint(
  db: DatabaseSync,
  input: {
    readonly propertyId: number;
    readonly reservationId?: number | null;
    readonly roomId?: number | null;
    readonly guestName: string;
    readonly category: ComplaintCategory;
    readonly severity: ComplaintSeverity;
    readonly description: string;
    readonly assignedToRole?: string | null;
    readonly createMaintenanceOoo?: boolean;
    readonly actorUserId: number;
    readonly now?: Date;
  }
): GuestComplaintRecord {
  if (!hasTable(db, 'guest_complaints')) {
    throw new Error('MIGRATION_REQUIRED: table guest_complaints absente.');
  }
  const guestName = String(input.guestName ?? '').trim();
  const description = String(input.description ?? '').trim();
  if (!guestName || !description) {
    throw new Error('INVALID_COMPLAINT: nom du client et description obligatoires.');
  }
  const category = String(input.category ?? 'OTHER').toUpperCase() as ComplaintCategory;
  if (!VALID_CATEGORIES.has(category)) {
    throw new Error(`INVALID_CATEGORY: categorie invalide (${input.category}).`);
  }
  const severity = String(input.severity ?? 'MEDIUM').toUpperCase() as ComplaintSeverity;
  if (!VALID_SEVERITIES.has(severity)) {
    throw new Error(`INVALID_SEVERITY: severite invalide (${input.severity}).`);
  }

  return withTransaction(db, () => {
    const businessDate = getCurrentBusinessDate(db, input.propertyId);
    const complaintNo = nextComplaintNo(db, businessDate);
    const createdAt = nowAlgiersIso(input.now);

    let linkedOooBlockId: number | null = null;
    if (input.createMaintenanceOoo && category === 'MAINTENANCE' && input.roomId) {
      const blk = createRoomBlock(db, {
        roomId: input.roomId,
        blockType: 'OOO',
        startDate: businessDate,
        endDate: addDaysYmd(businessDate, 1),
        reason: `Reclamation ${complaintNo}: ${description.slice(0, 80)}`,
        createdByUserId: input.actorUserId,
      });
      linkedOooBlockId = blk.id;
    }

    const ins = db
      .prepare(
        `INSERT INTO guest_complaints (
           property_id, complaint_no, business_date, reservation_id, room_id,
           guest_name, category, severity, description, assigned_to_role,
           status, linked_ooo_block_id, created_by, created_at
         )
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', ?, ?, ?)`
      )
      .run(
        input.propertyId,
        complaintNo,
        businessDate,
        input.reservationId ?? null,
        input.roomId ?? null,
        guestName,
        category,
        severity,
        description,
        input.assignedToRole?.trim() || null,
        linkedOooBlockId,
        input.actorUserId,
        createdAt
      );
    const id = Number(ins.lastInsertRowid);

    insertAuditLog(db, {
      propertyId: input.propertyId,
      entityType: 'guest_complaints',
      entityId: id,
      action: 'COMPLAINT_CREATED',
      userId: input.actorUserId,
      payload: { complaintNo, category, severity, roomId: input.roomId ?? null, linkedOooBlockId },
    });

    return listComplaints(db, { propertyId: input.propertyId }).find((c) => c.id === id)!;
  });
}

export function updateComplaintStatus(
  db: DatabaseSync,
  input: {
    readonly propertyId: number;
    readonly complaintId: number;
    readonly status: ComplaintStatus;
    readonly resolutionNote?: string | null;
    readonly actorUserId: number;
    readonly now?: Date;
  }
): GuestComplaintRecord {
  const status = String(input.status ?? '').toUpperCase() as ComplaintStatus;
  if (!VALID_STATUSES.has(status)) {
    throw new Error(`INVALID_STATUS: statut invalide (${input.status}).`);
  }

  return withTransaction(db, () => {
    const existing = db
      .prepare(`SELECT id, property_id, complaint_no FROM guest_complaints WHERE id = ?`)
      .get(input.complaintId) as { id: number; property_id: number; complaint_no: string } | undefined;
    if (!existing || existing.property_id !== input.propertyId) {
      throw new Error(`COMPLAINT_NOT_FOUND: reclamation #${input.complaintId} introuvable.`);
    }

    const nowIso = nowAlgiersIso(input.now);
    const resolvedAt = status === 'RESOLVED' ? nowIso : null;
    const resolvedBy = status === 'RESOLVED' ? input.actorUserId : null;

    db.prepare(
      `UPDATE guest_complaints
       SET status = ?, resolution_note = COALESCE(?, resolution_note),
           resolved_at = ?, resolved_by = ?
       WHERE id = ?`
    ).run(status, input.resolutionNote?.trim() || null, resolvedAt, resolvedBy, existing.id);

    insertAuditLog(db, {
      propertyId: input.propertyId,
      entityType: 'guest_complaints',
      entityId: existing.id,
      action: 'COMPLAINT_STATUS_UPDATED',
      userId: input.actorUserId,
      payload: { complaintNo: existing.complaint_no, status },
    });

    return listComplaints(db, { propertyId: input.propertyId }).find((c) => c.id === existing.id)!;
  });
}

/**
 * Helper léger pour le Brief du Matin : retourne les réclamations CRITICAL
 * restées OPEN depuis plus de 4 heures.
 */
export function listOverdueCriticalComplaints(
  db: DatabaseSync,
  propertyId: number,
  now?: Date
): Array<{ id: number; complaintNo: string; roomId: number | null; guestName: string; hoursOpen: number }> {
  if (!hasTable(db, 'guest_complaints')) return [];
  const rows = db
    .prepare(
      `SELECT id, complaint_no, room_id, guest_name, created_at
       FROM guest_complaints
       WHERE property_id = ? AND severity = 'CRITICAL' AND status = 'OPEN'`
    )
    .all(propertyId) as Array<{
    id: number;
    complaint_no: string;
    room_id: number | null;
    guest_name: string;
    created_at: string;
  }>;

  const nowMs = (now ?? new Date()).getTime();
  const out: Array<{ id: number; complaintNo: string; roomId: number | null; guestName: string; hoursOpen: number }> = [];
  for (const r of rows) {
    const createdMs = Date.parse(r.created_at);
    if (!Number.isFinite(createdMs)) continue;
    const hoursOpen = (nowMs - createdMs) / 3_600_000;
    if (hoursOpen > 4) {
      out.push({
        id: r.id,
        complaintNo: r.complaint_no,
        roomId: r.room_id,
        guestName: r.guest_name,
        hoursOpen: Math.round(hoursOpen * 10) / 10,
      });
    }
  }
  return out;
}
