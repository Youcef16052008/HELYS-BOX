/**
 * Protocole FIAS (Fidelio Interface Application Specification) pur.
 * Framing strict : STX (0x02) + RecordType + |FieldKey + Value ... + | + ETX (0x03).
 * Aucune dépendance Node/réseau : réutilisable partout et testable à l'octet près.
 */

export const FIAS_STX = 0x02;
export const FIAS_ETX = 0x03;

export type FiasRecordType =
  | 'LS' // Link Start
  | 'LA' // Link Alive
  | 'LE' // Link End
  | 'LD' // Link Description
  | 'LR' // Link Record
  | 'GI' // Guest Check-In
  | 'GO' // Guest Check-Out
  | 'GC' // Guest Change (Room Move / Extension)
  | 'KR' // Key Request
  | 'KA' // Key Answer
  | 'DR' // Database Resync
  | 'RE' // Room Equipment / Wake-up / Message
  | 'PS' // Posting Simple
  | 'PA'; // Posting Answer

export interface FiasFrame {
  readonly recordType: FiasRecordType | string;
  readonly fields: Readonly<Record<string, string>>;
}

/**
 * Sérialise une trame FIAS en Buffer binaire exact (`0x02 ... | 0x03`).
 */
export function encodeFiasFrame(frame: FiasFrame): Buffer {
  const parts: string[] = [frame.recordType.trim().toUpperCase()];
  for (const [key, value] of Object.entries(frame.fields)) {
    const cleanKey = key.trim().toUpperCase();
    const cleanVal = Array.from(String(value), (ch) => {
      const code = ch.charCodeAt(0);
      return code === FIAS_STX || code === FIAS_ETX || ch === '|' ? ' ' : ch;
    }).join('');
    parts.push(`${cleanKey}${cleanVal}`);
  }
  const body = `${parts.join('|')}|`;
  const bodyBuf = Buffer.from(body, 'utf8');
  const out = Buffer.allocUnsafe(bodyBuf.length + 2);
  out[0] = FIAS_STX;
  bodyBuf.copy(out, 1);
  out[out.length - 1] = FIAS_ETX;
  return out;
}

/**
 * Décode une trame FIAS unique depuis un Buffer ou une chaîne.
 */
export function decodeFiasFrame(input: Buffer | string): FiasFrame {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  const stxIdx = buf.indexOf(FIAS_STX);
  const etxIdx = buf.indexOf(FIAS_ETX, stxIdx === -1 ? 0 : stxIdx + 1);
  if (stxIdx === -1 || etxIdx === -1 || etxIdx <= stxIdx + 1) {
    throw new Error('INVALID_FIAS_FRAME: marqueurs STX (0x02) / ETX (0x03) absents ou invalides.');
  }
  const body = buf.subarray(stxIdx + 1, etxIdx).toString('utf8');
  const tokens = body.split('|').filter((t) => t.length > 0);
  if (tokens.length === 0) {
    throw new Error('INVALID_FIAS_FRAME: trame vide.');
  }
  const recordType = tokens[0].toUpperCase();
  const fields: Record<string, string> = {};
  for (let i = 1; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (tok.length < 2) continue;
    const key = tok.slice(0, 2).toUpperCase();
    fields[key] = tok.slice(2);
  }
  return { recordType, fields };
}

/**
 * Extrait toutes les trames FIAS complètes d'un flux TCP fragmenté.
 */
export function extractFiasFrames(streamBuf: Buffer): {
  readonly frames: FiasFrame[];
  readonly remainder: Buffer;
} {
  const frames: FiasFrame[] = [];
  let offset = 0;

  while (offset < streamBuf.length) {
    const stx = streamBuf.indexOf(FIAS_STX, offset);
    if (stx === -1) {
      return { frames, remainder: Buffer.alloc(0) };
    }
    const etx = streamBuf.indexOf(FIAS_ETX, stx + 1);
    if (etx === -1) {
      return { frames, remainder: streamBuf.subarray(stx) };
    }
    const slice = streamBuf.subarray(stx, etx + 1);
    frames.push(decodeFiasFrame(slice));
    offset = etx + 1;
  }

  return { frames, remainder: Buffer.alloc(0) };
}

export function buildLinkStartFrame(dateYmd = '261219', timeHms = '120000'): Buffer {
  return encodeFiasFrame({ recordType: 'LS', fields: { DA: dateYmd, TI: timeHms } });
}

export function buildLinkAliveFrame(dateYmd = '261219', timeHms = '120000'): Buffer {
  return encodeFiasFrame({ recordType: 'LA', fields: { DA: dateYmd, TI: timeHms } });
}

export function buildGuestCheckInFrame(input: {
  readonly roomNumber: string;
  readonly reservationId: number | string;
  readonly guestName: string;
  readonly arrivalYmd: string;
  readonly departureYmd: string;
  readonly classOfService?: string;
}): Buffer {
  return encodeFiasFrame({
    recordType: 'GI',
    fields: {
      RN: input.roomNumber,
      G_: String(input.reservationId),
      GN: input.guestName,
      GA: input.arrivalYmd.replace(/-/g, ''),
      GD: input.departureYmd.replace(/-/g, ''),
      CS: input.classOfService ?? 'STD',
    },
  });
}

export function buildGuestCheckOutFrame(roomNumber: string, reservationId: number | string): Buffer {
  return encodeFiasFrame({
    recordType: 'GO',
    fields: {
      RN: roomNumber,
      G_: String(reservationId),
    },
  });
}

export function buildGuestChangeFrame(input: {
  readonly oldRoomNumber: string;
  readonly newRoomNumber: string;
  readonly reservationId: number | string;
  readonly newDepartureYmd?: string;
}): Buffer {
  const fields: Record<string, string> = {
    RO: input.oldRoomNumber,
    RN: input.newRoomNumber,
    G_: String(input.reservationId),
  };
  if (input.newDepartureYmd) {
    fields.GD = input.newDepartureYmd.replace(/-/g, '');
  }
  return encodeFiasFrame({ recordType: 'GC', fields });
}

export function buildKeyRequestFrame(input: {
  readonly roomNumber: string;
  readonly encoderId: string;
  readonly keyType?: 'N' | 'D' | 'E'; // New / Duplicate / Extend
  readonly keyCount?: number;
  readonly arrivalYmd: string;
  readonly departureYmd: string;
  readonly accessZones?: readonly string[];
}): Buffer {
  const fields: Record<string, string> = {
    KC: input.encoderId,
    KT: input.keyType ?? 'N',
    KN: String(input.keyCount ?? 1),
    RN: input.roomNumber,
    GA: input.arrivalYmd.replace(/-/g, ''),
    GD: input.departureYmd.replace(/-/g, ''),
  };
  if (input.accessZones && input.accessZones.length > 0) {
    fields.A0 = input.accessZones.join(',');
  }
  return encodeFiasFrame({ recordType: 'KR', fields });
}
