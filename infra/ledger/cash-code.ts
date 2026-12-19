/**
 * Source de vérité unique serveur pour identifier un mouvement d'espèces physiques.
 * Retourne `true` UNIQUEMENT pour `CASH` (exclut CARD, CHEQUE, BANK_TRANSFER, BARIDIMOB, DIRECT_BILL, etc.).
 */
export function isCashTransactionCode(code: string | null | undefined): boolean {
  return (code ?? '').trim().toUpperCase() === 'CASH';
}
