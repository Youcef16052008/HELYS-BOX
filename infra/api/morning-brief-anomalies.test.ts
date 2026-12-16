import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { bootstrapCoreV2Database } from '../db/sqlite-bootstrap.ts';
import { buildMorningBrief } from './morning-brief-service.ts';
import { R2_MAX_DISCOUNT_PCT } from './morning-brief-service.ts';
import type { MorningBriefResponse } from './morning-brief-service.ts';
import { appendChainedLedgerEntry } from '../ledger/ledger-helpers.ts';
import { hashManagerPin } from '../../core/ledger/accounting.ts';

process.env.NODE_ENV = 'test';

const LOCAL_TMP_ROOT = resolve(process.cwd(), '.tmp-tests');
mkdirSync(LOCAL_TMP_ROOT, { recursive: true });

const BUSINESS_DATE = '2026-06-15';

function withDb(fn: (db: DatabaseSync, dir: string) => void): void {
  const dir = mkdtempSync(join(LOCAL_TMP_ROOT, 'helys-rules-anomaly-'));
  const dbPath = join(dir, 'anomaly.sqlite');
  const db = bootstrapCoreV2Database({ dbPath, businessDate: BUSINESS_DATE });
  try {
    fn(db, dir);
  } finally {
    db.close();
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // Windows peut conserver un handle WAL quelques millisecondes.
    }
  }
}

function rule(brief: MorningBriefResponse, id: string) {
  const found = brief.rules.find((r) => r.id === id);
  assert.ok(found, `la regle ${id} doit exister dans le brief`);
  return found;
}

/** Baseline : toutes les regles doivent etre OK sur la base de test intacte. */
test('Anomalies R1-R6 : baseline saine, les 7 regles sont OK avant injection', () => {
  withDb((db) => {
    const wal = db.prepare('PRAGMA journal_mode').get() as { journal_mode: string };
    assert.equal(wal.journal_mode.toLowerCase(), 'wal', 'base SQLite WAL reelle sur disque');

    const brief = buildMorningBrief(db, { propertyId: 1 });
    assert.equal(brief.businessDate, BUSINESS_DATE);
    for (const r of brief.rules) {
      assert.equal(r.status, 'OK', `baseline ${r.id} doit etre OK : ${r.message}`);
    }
    assert.equal(brief.alerts.length, 0);
    assert.equal(brief.discrepancies.length, 0);
  });
});

test('R1 anomalie : sejour especes sans acompte (no_post_flag) bascule en WARNING', () => {
  withDb((db) => {
    assert.equal(rule(buildMorningBrief(db, { propertyId: 1 }), 'R1').status, 'OK');

    // Sejour en cours regle en especes avec blocage extras : cas R1.
    db.prepare(
      `UPDATE reservations
       SET payment_method = 'CASH', no_post_flag = 1
       WHERE id = 2 AND status = 'CHECKED_IN'`
    ).run();

    const r1 = rule(buildMorningBrief(db, { propertyId: 1 }), 'R1');
    assert.equal(r1.status, 'WARNING');
    assert.equal(r1.count, 1);
    assert.match(r1.message, /1 sejour\(s\) especes sans acompte/);
  });
});

test('R2 anomalie : plafond remise > 10 % -> WARNING, et PIN/cloture aveugle manquants -> CRITICAL', () => {
  withDb((db) => {
    assert.equal(rule(buildMorningBrief(db, { propertyId: 1 }), 'R2').status, 'OK');

    // a) Plafond a 10 % avec PIN actif = encore conforme (borne incluse).
    db.prepare(`UPDATE hotel_security_policy SET reception_max_discount_pct = ? WHERE property_id = 1`).run(
      R2_MAX_DISCOUNT_PCT
    );
    assert.equal(
      rule(buildMorningBrief(db, { propertyId: 1 }), 'R2').status,
      'OK',
      'un plafond de 10 % avec PIN actif reste OK'
    );

    // b) Plafond au-dela du seuil -> WARNING.
    db.prepare(`UPDATE hotel_security_policy SET reception_max_discount_pct = ? WHERE property_id = 1`).run(
      R2_MAX_DISCOUNT_PCT + 1
    );
    const r2Cap = rule(buildMorningBrief(db, { propertyId: 1 }), 'R2');
    assert.equal(r2Cap.status, 'WARNING');
    assert.equal(r2Cap.count, R2_MAX_DISCOUNT_PCT + 1);
    assert.match(r2Cap.message, /trop permissif/);

    // c) Cloture aveugle desactivee -> CRITICAL.
    db.prepare(
      `UPDATE hotel_security_policy
       SET reception_max_discount_pct = 0, blind_cashier_closing = 0
       WHERE property_id = 1`
    ).run();
    const r2Blind = rule(buildMorningBrief(db, { propertyId: 1 }), 'R2');
    assert.equal(r2Blind.status, 'CRITICAL');
    assert.match(r2Blind.message, /Cloture de caisse aveugle desactivee/);

    // d) PIN Gerant absent -> CRITICAL.
    db.prepare(
      `UPDATE hotel_security_policy
       SET blind_cashier_closing = 1, manager_pin_hash = NULL
       WHERE property_id = 1`
    ).run();
    const r2Pin = rule(buildMorningBrief(db, { propertyId: 1 }), 'R2');
    assert.equal(r2Pin.status, 'CRITICAL');
    assert.match(r2Pin.message, /Aucun PIN Gerant/);

    // e) Retour a un etat conforme : PIN actif, plafond 5 %.
    db.prepare(
      `UPDATE hotel_security_policy
       SET manager_pin_hash = ?, reception_max_discount_pct = 5, blind_cashier_closing = 1
       WHERE property_id = 1`
    ).run(hashManagerPin('7391'));
    assert.equal(rule(buildMorningBrief(db, { propertyId: 1 }), 'R2').status, 'OK');
  });
});

test('R3 anomalie : cloture de caisse avec ecart bascule en CRITICAL avec exposition', () => {
  withDb((db) => {
    assert.equal(rule(buildMorningBrief(db, { propertyId: 1 }), 'R3').status, 'OK');

    // Ecart de 250,00 DA entre theorie et comptage physique.
    db.prepare(
      `UPDATE cashier_sessions
       SET status = 'CLOSED',
           expected_drop_minor = 5500000,
           actual_drop_minor = 5475000,
           closed_at = datetime('now')
       WHERE id = 1 AND business_date = ?`
    ).run(BUSINESS_DATE);

    const r3 = rule(buildMorningBrief(db, { propertyId: 1 }), 'R3');
    assert.equal(r3.status, 'CRITICAL');
    assert.equal(r3.count, 1);
    assert.equal(r3.exposureMinor, 25000, 'ecart de 25 000 centimes = 250,00 DA');
    assert.equal(r3.exposureDa, '250,00 DA');
    assert.match(r3.message, /1 cloture\(s\) de caisse avec ecart/);
  });
});

test('R4 anomalie : reglement cheque/virement sans reference bancaire bascule en CRITICAL', () => {
  withDb((db) => {
    assert.equal(rule(buildMorningBrief(db, { propertyId: 1 }), 'R4').status, 'OK');

    // Encaissement cheque sans reference : violation de la regle R4.
    appendChainedLedgerEntry(db, {
      businessDate: BUSINESS_DATE,
      folioWindowId: 5,
      transactionCodeId: 12,
      agentUserId: 2,
      counterpartyProfileId: 2,
      entryType: 'PAYMENT',
      amountMinor: -50000,
      reference: null,
    });

    const r4 = rule(buildMorningBrief(db, { propertyId: 1 }), 'R4');
    assert.equal(r4.status, 'CRITICAL');
    assert.equal(r4.count, 1);
    assert.match(r4.message, /1 reglement\(s\) cheque\/virement sans reference/);
  });

  // Contre-epreuve sur une base neuve : un cheque AVEC reference laisse R4 en OK.
  withDb((db) => {
    appendChainedLedgerEntry(db, {
      businessDate: BUSINESS_DATE,
      folioWindowId: 5,
      transactionCodeId: 12,
      agentUserId: 2,
      counterpartyProfileId: 2,
      entryType: 'PAYMENT',
      amountMinor: -50000,
      reference: 'CHQ-2026-0042',
    });
    assert.equal(rule(buildMorningBrief(db, { propertyId: 1 }), 'R4').status, 'OK');
  });
});

test('R5 anomalie : depart avec solde non nul bascule en CRITICAL avec exposition', () => {
  withDb((db) => {
    assert.equal(rule(buildMorningBrief(db, { propertyId: 1 }), 'R5').status, 'OK');

    // Depart du jour laisse avec un solde fenetre 1 positif.
    // La contrainte SQL impose departure_date > arrival_date : on garde 2026-06-16 et on
    // verifie un depart non solde du jour meme si sa date de depart est le lendemain.
    db.prepare(`UPDATE reservations SET status = 'CHECKED_OUT' WHERE id = 2`).run();
    // Le folio de la reservation 2 (window 5) porte deja des ecritures ; on ajoute une charge non reglee.
    appendChainedLedgerEntry(db, {
      businessDate: BUSINESS_DATE,
      folioWindowId: 5,
      transactionCodeId: 4,
      agentUserId: 2,
      counterpartyProfileId: 2,
      entryType: 'POSTING',
      amountMinor: 30000,
    });

    const r5 = rule(buildMorningBrief(db, { propertyId: 1 }), 'R5');
    assert.equal(r5.status, 'CRITICAL');
    assert.equal(r5.count, 1);
    assert.ok(r5.exposureMinor > 0, 'le solde non nul doit etre chiffre');
    assert.match(r5.message, /1 depart\(s\) avec solde non nul/);
  });
});

test('R6 anomalie : chaine SHA-256 rompue bascule en CRITICAL', () => {
  withDb((db) => {
    assert.equal(rule(buildMorningBrief(db, { propertyId: 1 }), 'R6').status, 'OK');

    // Le grand livre est scelle par trigger : on insere une ecriture au chain_seq incoherent
    // (insertion, pas update/delete) pour rompre reellement la sequence.
    db.prepare(
      `INSERT INTO ledger_entries (
         property_id, business_date, folio_window_id, transaction_code_id,
         agent_user_id, counterparty_profile_id, entry_type, amount_minor, quantity,
         chain_seq, prev_hash, entry_hash
       ) VALUES (1, ?, 9, 4, 2, 4, 'POSTING', 10000, 1, 99, 'faux-prev-hash', 'faux-entry-hash')`
    ).run(BUSINESS_DATE);

    const r6 = rule(buildMorningBrief(db, { propertyId: 1 }), 'R6');
    assert.equal(r6.status, 'CRITICAL');
    assert.match(r6.message, /Rupture de chaine detectee/);

    // L'alerte critique est bien remontee (R6 n'est pas exclue comme R7).
    const brief = buildMorningBrief(db, { propertyId: 1 });
    assert.ok(
      brief.alerts.some((a) => a.ruleId === 'R6' && a.severity === 'CRITICAL'),
      'R6 critique doit produire une alerte actionnable'
    );
  });
});
