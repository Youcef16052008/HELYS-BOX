import type { DatabaseSync } from 'node:sqlite';
import type { UserRole } from '../../core/operations/types.ts';
import { hasColumn, insertAuditLog, withTransaction } from './db-tx.ts';

export interface UpdateProfileInput {
  readonly profileId: number;
  readonly propertyId: number;
  readonly actorUserId: number;
  readonly actorRole: UserRole;
  readonly lastName?: string;
  readonly firstName?: string | null;
  readonly phone?: string | null;
  readonly email?: string | null;
  readonly nationality?: string | null;
  readonly idDocType?: 'CNI' | 'PASSPORT' | 'PERMIS' | null;
  readonly idDocNumber?: string | null;
  readonly taxId?: string | null;
  readonly nis?: string | null;
  readonly rc?: string | null;
  readonly ai?: string | null;
  readonly directBillEnabled?: boolean;
  readonly creditLimitMinor?: number;
  readonly isRestricted?: boolean;
  readonly notes?: string | null;
}

export interface ProfileRecord {
  readonly id: number;
  readonly profileType: string;
  readonly lastName: string;
  readonly firstName: string | null;
  readonly phone: string | null;
  readonly email: string | null;
  readonly taxId: string | null;
  readonly nis: string | null;
  readonly rc: string | null;
  readonly ai: string | null;
  readonly directBillEnabled: boolean;
  readonly creditLimitMinor: number;
  readonly isRestricted: boolean;
}

export function updateProfile(db: DatabaseSync, input: UpdateProfileInput): ProfileRecord {
  return withTransaction(db, () => {
    const hasProp = hasColumn(db, 'profiles', 'property_id');
    const hasNis = hasColumn(db, 'profiles', 'nis');
    const hasRc = hasColumn(db, 'profiles', 'rc');
    const hasAi = hasColumn(db, 'profiles', 'ai');
    const hasCredit = hasColumn(db, 'profiles', 'credit_limit_minor');
    const hasRestricted = hasColumn(db, 'profiles', 'is_restricted');

    const existing = db
      .prepare(
        `SELECT id, profile_type, last_name, first_name, phone, email, nationality,
                id_doc_type, id_doc_number, tax_id, direct_bill_enabled, notes
                ${hasProp ? ', property_id' : ''}
                ${hasNis ? ', nis' : ''}
                ${hasRc ? ', rc' : ''}
                ${hasAi ? ', ai' : ''}
                ${hasCredit ? ', credit_limit_minor' : ''}
                ${hasRestricted ? ', is_restricted' : ''}
         FROM profiles WHERE id = ?`
      )
      .get(input.profileId) as
      | {
          id: number;
          profile_type: string;
          last_name: string;
          first_name: string | null;
          phone: string | null;
          email: string | null;
          nationality: string | null;
          id_doc_type: string | null;
          id_doc_number: string | null;
          tax_id: string | null;
          direct_bill_enabled: number;
          notes: string | null;
          property_id?: number;
          nis?: string | null;
          rc?: string | null;
          ai?: string | null;
          credit_limit_minor?: number;
          is_restricted?: number;
        }
      | undefined;

    if (!existing) {
      throw new Error(`PROFILE_NOT_FOUND: profil #${input.profileId} introuvable.`);
    }
    if (hasProp && (existing.property_id ?? 1) !== input.propertyId) {
      throw new Error('FORBIDDEN_PROPERTY_ACCESS: profil hors etablissement actif.');
    }

    if (input.creditLimitMinor !== undefined) {
      if (input.actorRole !== 'ADMIN' && input.actorRole !== 'MANAGER') {
        throw new Error('FORBIDDEN_CREDIT_LIMIT_ROLE: seul ADMIN ou MANAGER peut modifier credit_limit_minor.');
      }
      if (!Number.isSafeInteger(input.creditLimitMinor) || input.creditLimitMinor < 0) {
        throw new Error('INVALID_CREDIT_LIMIT: plafond AR invalide (entier >= 0 requis).');
      }
    }

    const nextLastName = input.lastName !== undefined ? input.lastName.trim() : existing.last_name;
    if (!nextLastName) {
      throw new Error('INVALID_PROFILE_NAME: lastName obligatoire.');
    }

    const nextFirstName = input.firstName !== undefined ? input.firstName : existing.first_name;
    const nextPhone = input.phone !== undefined ? input.phone : existing.phone;
    const nextEmail = input.email !== undefined ? input.email : existing.email;
    const nextNat = input.nationality !== undefined ? input.nationality : existing.nationality;
    const nextDocType = input.idDocType !== undefined ? input.idDocType : existing.id_doc_type;
    const nextDocNum = input.idDocNumber !== undefined ? input.idDocNumber : existing.id_doc_number;
    const nextTaxId = input.taxId !== undefined ? input.taxId : existing.tax_id;
    const nextDirectBill =
      input.directBillEnabled !== undefined ? (input.directBillEnabled ? 1 : 0) : existing.direct_bill_enabled;
    const nextNotes = input.notes !== undefined ? input.notes : existing.notes;
    const nextNis = input.nis !== undefined ? input.nis : (existing.nis ?? null);
    const nextRc = input.rc !== undefined ? input.rc : (existing.rc ?? null);
    const nextAi = input.ai !== undefined ? input.ai : (existing.ai ?? null);
    const nextCredit =
      input.creditLimitMinor !== undefined ? input.creditLimitMinor : (existing.credit_limit_minor ?? 0);
    const nextRestricted =
      input.isRestricted !== undefined ? (input.isRestricted ? 1 : 0) : (existing.is_restricted ?? 0);

    const setClauses = [
      'last_name = ?',
      'first_name = ?',
      'phone = ?',
      'email = ?',
      'nationality = ?',
      'id_doc_type = ?',
      'id_doc_number = ?',
      'tax_id = ?',
      'direct_bill_enabled = ?',
      'notes = ?',
    ];
    const params: Array<string | number | null> = [
      nextLastName,
      nextFirstName,
      nextPhone,
      nextEmail,
      nextNat,
      nextDocType,
      nextDocNum,
      nextTaxId,
      nextDirectBill,
      nextNotes,
    ];
    if (hasNis) {
      setClauses.push('nis = ?');
      params.push(nextNis);
    }
    if (hasRc) {
      setClauses.push('rc = ?');
      params.push(nextRc);
    }
    if (hasAi) {
      setClauses.push('ai = ?');
      params.push(nextAi);
    }
    if (hasCredit) {
      setClauses.push('credit_limit_minor = ?');
      params.push(nextCredit);
    }
    if (hasRestricted) {
      setClauses.push('is_restricted = ?');
      params.push(nextRestricted);
    }
    params.push(input.profileId);

    db.prepare(`UPDATE profiles SET ${setClauses.join(', ')} WHERE id = ?`).run(...params);

    insertAuditLog(db, {
      propertyId: input.propertyId,
      entityType: 'profiles',
      entityId: input.profileId,
      action: 'PROFILE_UPDATED',
      userId: input.actorUserId,
      payload: {
        lastName: nextLastName,
        taxId: nextTaxId,
        directBillEnabled: nextDirectBill === 1,
        creditLimitMinor: nextCredit,
        isRestricted: nextRestricted === 1,
      },
    });

    return {
      id: input.profileId,
      profileType: existing.profile_type,
      lastName: nextLastName,
      firstName: nextFirstName,
      phone: nextPhone,
      email: nextEmail,
      taxId: nextTaxId,
      nis: nextNis,
      rc: nextRc,
      ai: nextAi,
      directBillEnabled: nextDirectBill === 1,
      creditLimitMinor: nextCredit,
      isRestricted: nextRestricted === 1,
    };
  });
}
