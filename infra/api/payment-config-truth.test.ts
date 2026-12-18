import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ENV_EXAMPLE = resolve(process.cwd(), '.env.example');

function parseEnvExample(): Map<string, string> {
  const map = new Map<string, string>();
  const lines = readFileSync(ENV_EXAMPLE, 'utf8').split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    map.set(line.slice(0, eq).trim(), line.slice(eq + 1).trim());
  }
  return map;
}

test('FIN-028 .env.example: les variables mortes des prestataires en ligne sont purgées', () => {
  const config = parseEnvExample();

  const removedProviderKeys = [
    'SATIM_API_BASE',
    'SATIM_TERMINAL_ID',
    'SATIM_USER',
    'SATIM_PASSWORD',
    'SATIM_RETURN_URL',
    'SATIM_FAIL_URL',
    'CHARGILY_API_KEY',
    'BARIDPAY_MERCHANT_ID',
    'BYOP_API_KEY',
    'BYOP_GATEWAY_URL',
    'CPAZONEPAY_API_KEY',
    'CPAZONEPAY_MERCHANT_ID',
  ];

  for (const key of removedProviderKeys) {
    assert.equal(config.has(key), false, `${key} doit être purgé de .env.example`);
  }

  for (const [key] of config) {
    assert.equal(
      /^(SATIM_|CHARGILY|BARIDPAY|BYOP_|CPAZONEPAY|HELYS_HUB_)/.test(key),
      false,
      `${key} ne doit plus figurer dans .env.example`
    );
  }

  assert.ok(config.has('HELYS_DEPLOY_MODE'));
});

test('FIN-028 OCR: le téléchargement de modèles est explicitement optionnel et vide par défaut', () => {
  const config = parseEnvExample();
  assert.equal(config.get('HELYS_OCR_AUTO_PROVISION') ?? '', '', 'le provisioning OCR doit être désactivé par défaut');
  assert.ok(config.has('HELYS_OCR_TESSDATA_DIR'));
});