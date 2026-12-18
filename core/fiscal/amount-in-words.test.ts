import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatDzdAmountInWordsFr,
  formatInvoiceAmountInWordsMention,
  integerToFrenchWords,
} from './amount-in-words.ts';

test('formatDzdAmountInWordsFr converts required pilot DGI amounts accurately', () => {
  assert.equal(formatDzdAmountInWordsFr(0), 'Zéro dinar algérien');
  assert.equal(formatDzdAmountInWordsFr(1_250_000), 'Douze mille cinq cents dinars algériens');
  assert.equal(
    formatDzdAmountInWordsFr(1_000_050),
    'Dix mille dinars algériens et cinquante centimes'
  );
  assert.equal(
    formatDzdAmountInWordsFr(2_487_550),
    'Vingt-quatre mille huit cent soixante-quinze dinars algériens et cinquante centimes'
  );
});

test('integerToFrenchWords respects French grammar edge cases (80, 71, 81, 91, 200, 1000, millions)', () => {
  assert.equal(integerToFrenchWords(0), 'zéro');
  assert.equal(integerToFrenchWords(1), 'un');
  assert.equal(integerToFrenchWords(21), 'vingt et un');
  assert.equal(integerToFrenchWords(71), 'soixante et onze');
  assert.equal(integerToFrenchWords(80), 'quatre-vingts');
  assert.equal(integerToFrenchWords(81), 'quatre-vingt-un');
  assert.equal(integerToFrenchWords(91), 'quatre-vingt-onze');
  assert.equal(integerToFrenchWords(200), 'deux cents');
  assert.equal(integerToFrenchWords(205), 'deux cent cinq');
  assert.equal(integerToFrenchWords(1_000), 'mille');
  assert.equal(integerToFrenchWords(80_000), 'quatre-vingt mille');
  assert.equal(integerToFrenchWords(200_000), 'deux cent mille');
  assert.equal(integerToFrenchWords(1_000_000), 'un million');
  assert.equal(integerToFrenchWords(200_000_000), 'deux cents millions');
});

test('formatDzdAmountInWordsFr handles singulars, exact millions, credit notes, and invoice mentions', () => {
  assert.equal(formatDzdAmountInWordsFr(100), 'Un dinar algérien');
  assert.equal(formatDzdAmountInWordsFr(101), 'Un dinar algérien et un centime');
  assert.equal(formatDzdAmountInWordsFr(100_000_000), 'Un million de dinars algériens');
  assert.equal(formatDzdAmountInWordsFr(-1_250_000), 'Moins douze mille cinq cents dinars algériens');

  assert.equal(
    formatInvoiceAmountInWordsMention(2_487_550, 'INV'),
    'Arrêtée la présente facture à la somme de : Vingt-quatre mille huit cent soixante-quinze dinars algériens et cinquante centimes.'
  );
  assert.equal(
    formatInvoiceAmountInWordsMention(1_250_000, 'CN'),
    'Arrêté le présent avoir à la somme de : Douze mille cinq cents dinars algériens.'
  );
  assert.equal(
    formatInvoiceAmountInWordsMention(1_000_050, 'REC'),
    'Arrêté le présent reçu à la somme de : Dix mille dinars algériens et cinquante centimes.'
  );
});


test('LOG-15: les montants hors plage supportée échouent au lieu d afficher "undefined"', () => {
  assert.throws(() => integerToFrenchWords(1_000_000_000_000), /AMOUNT_OUT_OF_SUPPORTED_RANGE/);
  assert.throws(() => formatDzdAmountInWordsFr(9_000_000_000_000_00), /AMOUNT_OUT_OF_SUPPORTED_RANGE/);
  const maxWords = integerToFrenchWords(999_999_999_999);
  assert.ok(!maxWords.includes('undefined'));
  assert.ok(maxWords.includes('milliards'));
});
