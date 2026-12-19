import net from 'node:net';
import type { DatabaseSync } from 'node:sqlite';
import { nowAlgiersIso } from '../../core/operations/fsm.ts';
import { extractFiasFrames } from '../../core/hardware/fias-protocol.ts';
import type { FiasFrame } from '../../core/hardware/fias-protocol.ts';

export type HardwareEndpointKind =
  | 'ONITY_FIAS'
  | 'VINGCARD_VISIONLINE'
  | 'RADIUS_WIFI'
  | 'ESC_POS_PRINTER';

export interface HardwareEndpointRecord {
  readonly id: number;
  readonly propertyId: number;
  readonly kind: HardwareEndpointKind;
  readonly name: string;
  readonly host: string;
  readonly port: number;
  readonly isEnabled: boolean;
  readonly lastSeenAt: string | null;
  readonly lastError: string | null;
}

export function upsertHardwareEndpoint(
  db: DatabaseSync,
  input: {
    readonly propertyId: number;
    readonly kind: HardwareEndpointKind;
    readonly name: string;
    readonly host: string;
    readonly port: number;
    readonly isEnabled?: boolean;
  }
): HardwareEndpointRecord {
  const nowIso = nowAlgiersIso();
  const existing = db
    .prepare(`SELECT id FROM hardware_endpoints WHERE property_id = ? AND kind = ? LIMIT 1`)
    .get(input.propertyId, input.kind) as { id: number } | undefined;

  if (existing) {
    db.prepare(
      `UPDATE hardware_endpoints
       SET name = ?, host = ?, port = ?, is_enabled = ?, updated_at = ?
       WHERE id = ?`
    ).run(input.name, input.host, input.port, input.isEnabled === false ? 0 : 1, nowIso, existing.id);
    return {
      id: existing.id,
      propertyId: input.propertyId,
      kind: input.kind,
      name: input.name,
      host: input.host,
      port: input.port,
      isEnabled: input.isEnabled !== false,
      lastSeenAt: null,
      lastError: null,
    };
  }

  const ins = db
    .prepare(
      `INSERT INTO hardware_endpoints (property_id, kind, name, host, port, is_enabled, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(input.propertyId, input.kind, input.name, input.host, input.port, input.isEnabled === false ? 0 : 1, nowIso);
  return {
    id: Number(ins.lastInsertRowid),
    propertyId: input.propertyId,
    kind: input.kind,
    name: input.name,
    host: input.host,
    port: input.port,
    isEnabled: input.isEnabled !== false,
    lastSeenAt: null,
    lastError: null,
  };
}

export function listHardwareEndpoints(db: DatabaseSync, propertyId: number): HardwareEndpointRecord[] {
  const rows = db
    .prepare(
      `SELECT id, property_id, kind, name, host, port, is_enabled, last_seen_at, last_error
       FROM hardware_endpoints WHERE property_id = ? ORDER BY id ASC`
    )
    .all(propertyId) as Array<{
    id: number;
    property_id: number;
    kind: HardwareEndpointKind;
    name: string;
    host: string;
    port: number;
    is_enabled: number;
    last_seen_at: string | null;
    last_error: string | null;
  }>;
  return rows.map((r) => ({
    id: r.id,
    propertyId: r.property_id,
    kind: r.kind,
    name: r.name,
    host: r.host,
    port: r.port,
    isEnabled: r.is_enabled === 1,
    lastSeenAt: r.last_seen_at,
    lastError: r.last_error,
  }));
}

/**
 * Envoie une trame binaire FIAS sur un socket TCP avec timeout strict.
 */
export function sendTcpFiasFrame(
  host: string,
  port: number,
  frame: Buffer,
  timeoutMs = 1500
): Promise<{ readonly responseRaw: string; readonly frames: FiasFrame[] }> {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host, port });
    let buffer = Buffer.alloc(0);
    let settled = false;

    const done = (err?: Error, res?: { responseRaw: string; frames: FiasFrame[] }) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      if (err) reject(err);
      else resolve(res!);
    };

    socket.setTimeout(timeoutMs);
    socket.on('timeout', () => done(new Error(`FIAS_TIMEOUT: ${host}:${port}`)));
    socket.on('error', (err) => done(err));
    socket.on('connect', () => {
      socket.write(frame);
    });
    socket.on('data', (chunk) => {
      const chunkBuf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
      buffer = Buffer.concat([buffer, chunkBuf]);
      const parsed = extractFiasFrames(buffer);
      if (parsed.frames.length > 0) {
        done(undefined, { responseRaw: buffer.toString('utf8'), frames: parsed.frames });
      }
    });
  });
}

/**
 * Dispatche une commande matérielle de manière résiliente :
 * en cas d'équipement hors-ligne ou injoignable, l'opération métier (check-in,
 * room move, check-out) ne crashe JAMAIS — la commande reste `PENDING` dans
 * `hardware_dispatch_log` pour retry ultérieur.
 */
export async function dispatchHardwareCommand(
  db: DatabaseSync,
  input: {
    readonly propertyId: number;
    readonly kind: HardwareEndpointKind;
    readonly commandType: string;
    readonly reservationId?: number | null;
    readonly frame: Buffer;
    readonly timeoutMs?: number;
  }
): Promise<{
  readonly dispatchId: number;
  readonly status: 'ACK' | 'PENDING';
  readonly error: string | null;
  readonly responseRaw: string | null;
}> {
  const nowIso = nowAlgiersIso();
  const endpoint = db
    .prepare(
      `SELECT id, host, port, is_enabled
       FROM hardware_endpoints
       WHERE property_id = ? AND kind = ? AND is_enabled = 1
       LIMIT 1`
    )
    .get(input.propertyId, input.kind) as
    | { id: number; host: string; port: number; is_enabled: number }
    | undefined;

  const payloadRaw = input.frame.toString('hex');
  const ins = db
    .prepare(
      `INSERT INTO hardware_dispatch_log (
         property_id, endpoint_id, kind, command_type, reservation_id,
         payload_raw, status, attempts, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, 'PENDING', 0, ?, ?)`
    )
    .run(
      input.propertyId,
      endpoint?.id ?? null,
      input.kind,
      input.commandType,
      input.reservationId ?? null,
      payloadRaw,
      nowIso,
      nowIso
    );
  const dispatchId = Number(ins.lastInsertRowid);

  if (!endpoint) {
    const errMsg = `ENDPOINT_OFFLINE: aucun equipement ${input.kind} actif configure.`;
    db.prepare(
      `UPDATE hardware_dispatch_log SET attempts = 1, last_error = ?, updated_at = ? WHERE id = ?`
    ).run(errMsg, nowAlgiersIso(), dispatchId);
    return { dispatchId, status: 'PENDING', error: errMsg, responseRaw: null };
  }

  try {
    const res = await sendTcpFiasFrame(endpoint.host, endpoint.port, input.frame, input.timeoutMs ?? 1500);
    const doneIso = nowAlgiersIso();
    db.prepare(
      `UPDATE hardware_dispatch_log
       SET status = 'ACK', attempts = 1, response_raw = ?, last_error = NULL, updated_at = ?
       WHERE id = ?`
    ).run(res.responseRaw, doneIso, dispatchId);
    db.prepare(
      `UPDATE hardware_endpoints SET last_seen_at = ?, last_error = NULL, updated_at = ? WHERE id = ?`
    ).run(doneIso, doneIso, endpoint.id);
    return { dispatchId, status: 'ACK', error: null, responseRaw: res.responseRaw };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    const failIso = nowAlgiersIso();
    db.prepare(
      `UPDATE hardware_dispatch_log
       SET status = 'PENDING', attempts = 1, last_error = ?, updated_at = ?
       WHERE id = ?`
    ).run(errMsg, failIso, dispatchId);
    db.prepare(`UPDATE hardware_endpoints SET last_error = ?, updated_at = ? WHERE id = ?`).run(
      errMsg,
      failIso,
      endpoint.id
    );
    return { dispatchId, status: 'PENDING', error: errMsg, responseRaw: null };
  }
}

export function listHardwareDispatchLogs(db: DatabaseSync, propertyId: number, limit = 50) {
  return db
    .prepare(
      `SELECT id, kind, command_type, reservation_id, status, attempts, last_error, created_at, updated_at
       FROM hardware_dispatch_log
       WHERE property_id = ?
       ORDER BY id DESC
       LIMIT ?`
    )
    .all(propertyId, limit);
}
