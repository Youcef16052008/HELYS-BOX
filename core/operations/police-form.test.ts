import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluatePoliceCompleteness,
  renderPoliceFormPdfBuffer,
  renderPoliceRegisterCsv,
} from './police-form.ts';
import type { PoliceGuestFields, PoliceRecord } from './police-form.ts';

const INCOMPLETE_GUEST: PoliceGuestFields = {
  lastName: 'Boudiaf',
  firstName: 'Yacine',
  birthDate: null,
  birthPlace: '',
  nationality: null,
  idDocType: null,
  idDocNumber: null,
  idIssueDate: null,
  idIssuePlace: null,
  fatherName: null,
  motherName: null,
  profession: null,
  address: null,
  comingFrom: null,
  goingTo: null,
  phone: '+213 550 11 22 33',
};

const COMPLETE_GUEST: PoliceGuestFields = {
  lastName: 'Boudiaf',
  firstName: 'Yacine',
  birthDate: '1988-05-12',
  birthPlace: 'Alger Centre',
  nationality: 'Algérienne',
  idDocType: 'CNI',
  idDocNumber: '109876543210',
  idIssueDate: '2021-04-01',
  idIssuePlace: 'Daïra Sidi Mhamed',
  fatherName: 'Mohamed',
  motherName: 'Fatima Zohra',
  profession: 'Ingénieur',
  address: '12 Rue Didouche Mourad, Alger',
  comingFrom: 'Oran',
  goingTo: 'Constantine',
  phone: '+213 550 11 22 33',
};

function makeRecord(guest: PoliceGuestFields): PoliceRecord {
  const completeness = evaluatePoliceCompleteness(guest);
  return {
    propertyId: 1,
    hotelName: 'Hôtel El Aurassi Core',
    hotelWilaya: '16 - Alger',
    hotelCity: 'Alger',
    hotelAddress: 'Boulevard Frantz Fanon',
    hotelRc: '16/00-0012345B20',
    reservationId: 42,
    confirmationNo: 'HLY-20260615-AB12',
    status: 'CHECKED_IN',
    arrivalDate: '2026-06-15',
    departureDate: '2026-06-17',
    roomNumber: '201',
    roomTypeCode: 'DLX',
    adults: 1,
    children: 0,
    profileId: 1,
    guest,
    ...completeness,
  };
}

test('evaluatePoliceCompleteness highlights missing mandatory Algerian 24h police fields', () => {
  const res = evaluatePoliceCompleteness(INCOMPLETE_GUEST);
  assert.equal(res.isComplete, false);
  assert.deepEqual(res.missingFields, [
    'nationality',
    'birthDate',
    'birthPlace',
    'idDocType',
    'idDocNumber',
  ]);
  assert.ok(res.missingLabels.includes('Nationalité'));
  assert.ok(res.missingLabels.includes('Date de naissance'));
  assert.ok(res.missingLabels.includes('Lieu de naissance'));
  assert.ok(res.missingLabels.includes("Type de pièce d'identité"));
  assert.ok(res.missingLabels.includes("Numéro de pièce d'identité"));

  const complete = evaluatePoliceCompleteness(COMPLETE_GUEST);
  assert.equal(complete.isComplete, true);
  assert.deepEqual(complete.missingFields, []);
});

test('renderPoliceFormPdfBuffer generates valid PDF 1.4 flagging missing fields or complete status', () => {
  const incompletePdf = renderPoliceFormPdfBuffer(makeRecord(INCOMPLETE_GUEST)).toString('utf8');
  assert.ok(incompletePdf.startsWith('%PDF-1.4\n'));
  assert.ok(incompletePdf.includes('ALERTE CONFORMITE : CHAMPS OBLIGATOIRES MANQUANTS'));
  assert.ok(incompletePdf.includes('[MANQUANT - OBLIGATOIRE]'));
  assert.ok(incompletePdf.includes('HLY-20260615-AB12'));

  const completePdf = renderPoliceFormPdfBuffer(makeRecord(COMPLETE_GUEST)).toString('utf8');
  assert.ok(completePdf.includes('STATUT CONFORMITE : FICHE COMPLETE'));
  assert.ok(completePdf.includes('109876543210'));
  assert.ok(completePdf.includes('Alger Centre'));
});

test('renderPoliceRegisterCsv exports UTF-8 CSV and neutralizes spreadsheet formula injection', () => {
  const evilGuest: PoliceGuestFields = {
    ...COMPLETE_GUEST,
    lastName: '=CMD|calc',
    comingFrom: '+Oran, Centre',
  };
  const csv = renderPoliceRegisterCsv([makeRecord(evilGuest), makeRecord(INCOMPLETE_GUEST)]);
  assert.ok(csv.startsWith('\uFEFFConfirmation,Statut,Chambre,'));
  assert.ok(csv.includes("'=CMD|calc"), 'leading = must be neutralized');
  assert.ok(csv.includes("\"'"+'+Oran, Centre"'), 'leading + with comma must be neutralized and quoted');
  assert.ok(csv.includes(',OUI,'));
  assert.ok(csv.includes(',NON,'));
});

test('FIN-025: une date de naissance impossible ou future rend la fiche incomplete', () => {
  const invalidDates = ['2026-02-30', '2023-02-29', '2099-01-01', '1800-01-01', '1988-13-01', ''];
  for (const birthDate of invalidDates) {
    const guest: PoliceGuestFields = { ...COMPLETE_GUEST, birthDate };
    const result = evaluatePoliceCompleteness(guest);
    assert.equal(result.isComplete, false, `birthDate=${birthDate} doit être refusé`);
    assert.ok(result.missingFields.includes('birthDate'), `birthDate=${birthDate} manquant`);
  }

  const valid: PoliceGuestFields = { ...COMPLETE_GUEST, birthDate: '1988-05-12' };
  assert.equal(evaluatePoliceCompleteness(valid).isComplete, true);
});
