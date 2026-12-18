export interface ScfExportInput {
  readonly hotelName: string;
  readonly businessDateStart: string;
  readonly businessDateEnd: string;
  readonly ht9Minor: number;
  readonly ht19Minor: number;
  readonly vat9Minor: number;
  readonly vat19Minor: number;
  readonly touristTaxMinor: number;
  readonly stampDutyMinor: number;
  readonly cashPaymentsMinor: number;
  readonly bankPaymentsMinor: number;
}

export interface G50Summary {
  readonly hotelName: string;
  readonly periodStart: string;
  readonly periodEnd: string;
  readonly ht9Minor: number;
  readonly ht19Minor: number;
  readonly vat9Minor: number;
  readonly vat19Minor: number;
  readonly totalVatMinor: number;
  readonly touristTaxMinor: number;
  readonly stampDutyMinor: number;
  readonly totalTtcMinor: number;
}

export interface ScfJournalLine {
  readonly date: string;
  readonly journal: string;
  readonly account: string;
  readonly label: string;
  readonly debitMinor: number;
  readonly creditMinor: number;
}

export function neutralizeCsvFormula(raw: string): string {
  const s = String(raw ?? '');
  const trimmed = s.replace(/\r?\n/g, ' ');
  const safe = /^[=+\-@\t\r]/.test(trimmed) ? `'${trimmed}` : trimmed;
  if (safe.includes(',') || safe.includes('"') || safe.includes(';')) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function buildG50Summary(input: ScfExportInput): G50Summary {
  const totalVatMinor = input.vat9Minor + input.vat19Minor;
  const totalTtcMinor =
    input.ht9Minor +
    input.ht19Minor +
    totalVatMinor +
    input.touristTaxMinor +
    input.stampDutyMinor;
  return {
    hotelName: input.hotelName,
    periodStart: input.businessDateStart,
    periodEnd: input.businessDateEnd,
    ht9Minor: input.ht9Minor,
    ht19Minor: input.ht19Minor,
    vat9Minor: input.vat9Minor,
    vat19Minor: input.vat19Minor,
    totalVatMinor,
    touristTaxMinor: input.touristTaxMinor,
    stampDutyMinor: input.stampDutyMinor,
    totalTtcMinor,
  };
}

export function buildScfJournalLines(input: ScfExportInput): {
  readonly lines: ScfJournalLine[];
  readonly totalDebitsMinor: number;
  readonly totalCreditsMinor: number;
} {
  const d = input.businessDateEnd;
  const g50 = buildG50Summary(input);
  const lines: ScfJournalLine[] = [];

  if (g50.totalTtcMinor > 0) {
    lines.push({
      date: d,
      journal: 'VT',
      account: '411000',
      label: `Clients - Facturation ${input.hotelName}`,
      debitMinor: g50.totalTtcMinor,
      creditMinor: 0,
    });
  }
  const totalHt = input.ht9Minor + input.ht19Minor;
  if (totalHt > 0) {
    lines.push({
      date: d,
      journal: 'VT',
      account: '706000',
      label: 'Prestations hebergement et extras HT',
      debitMinor: 0,
      creditMinor: totalHt,
    });
  }
  if (g50.totalVatMinor > 0) {
    lines.push({
      date: d,
      journal: 'VT',
      account: '445700',
      label: 'TVA collectee (9% / 19%)',
      debitMinor: 0,
      creditMinor: g50.totalVatMinor,
    });
  }
  if (input.touristTaxMinor > 0) {
    lines.push({
      date: d,
      journal: 'VT',
      account: '447000',
      label: 'Taxe de sejour communale',
      debitMinor: 0,
      creditMinor: input.touristTaxMinor,
    });
  }
  if (input.stampDutyMinor > 0) {
    lines.push({
      date: d,
      journal: 'VT',
      account: '445800',
      label: 'Droit de timbre especes',
      debitMinor: 0,
      creditMinor: input.stampDutyMinor,
    });
  }

  if (input.cashPaymentsMinor > 0) {
    lines.push(
      {
        date: d,
        journal: 'CA',
        account: '530000',
        label: 'Caisse especes DZD',
        debitMinor: input.cashPaymentsMinor,
        creditMinor: 0,
      },
      {
        date: d,
        journal: 'CA',
        account: '411000',
        label: 'Reglements clients especes',
        debitMinor: 0,
        creditMinor: input.cashPaymentsMinor,
      }
    );
  }

  if (input.bankPaymentsMinor > 0) {
    lines.push(
      {
        date: d,
        journal: 'BQ',
        account: '512000',
        label: 'Banque / CIB / Virements',
        debitMinor: input.bankPaymentsMinor,
        creditMinor: 0,
      },
      {
        date: d,
        journal: 'BQ',
        account: '411000',
        label: 'Reglements clients banque/CIB',
        debitMinor: 0,
        creditMinor: input.bankPaymentsMinor,
      }
    );
  }

  const totalDebitsMinor = lines.reduce((s, l) => s + l.debitMinor, 0);
  const totalCreditsMinor = lines.reduce((s, l) => s + l.creditMinor, 0);
  return { lines, totalDebitsMinor, totalCreditsMinor };
}

export function buildScfCsv(input: ScfExportInput): {
  readonly csv: string;
  readonly g50: G50Summary;
  readonly totalDebitsMinor: number;
  readonly totalCreditsMinor: number;
} {
  const g50 = buildG50Summary(input);
  const { lines, totalDebitsMinor, totalCreditsMinor } = buildScfJournalLines(input);
  const header = 'Date,Journal,Compte_SCF,Libelle,Debit_DZD,Credit_DZD';
  const rows = lines.map((l) =>
    [
      neutralizeCsvFormula(l.date),
      neutralizeCsvFormula(l.journal),
      neutralizeCsvFormula(l.account),
      neutralizeCsvFormula(l.label),
      (l.debitMinor / 100).toFixed(2),
      (l.creditMinor / 100).toFixed(2),
    ].join(',')
  );
  return {
    csv: `\uFEFF${header}\n${rows.join('\n')}\n`,
    g50,
    totalDebitsMinor,
    totalCreditsMinor,
  };
}
