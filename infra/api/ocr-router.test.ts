import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { createOcrRouter, MAX_OCR_BASE64_BYTES } from './ocr-router.ts';
import { createSessionSigner } from './session-auth.ts';
import type { UserRole } from '../../core/operations/types.ts';

process.env.NODE_ENV = 'test';

const LOCAL_TMP_ROOT = resolve(process.cwd(), '.tmp-tests');
mkdirSync(LOCAL_TMP_ROOT, { recursive: true });

const SECRET = 'ocr-rbac-test-secret-32-characters-min';

function tokenFor(signer: ReturnType<typeof createSessionSigner>, userId: number, role: UserRole): string {
  return signer.sign({ userId, role, username: `u${userId}`, fullName: `User ${userId}` });
}

function buildApp() {
  const signer = createSessionSigner(SECRET);
  const app = express();
  app.use('/api/ocr', express.json({ limit: '3mb' }));
  app.use(
    '/api/ocr',
    createOcrRouter(signer, {
      runOcr: async (imageBase64, languages, docHint) => ({
        rawText: `stub-${languages.join('+')}-${docHint}-${imageBase64.length}`,
      }) as never,
    })
  );
  return app;
}

test('a) /api/ocr : 401 anonyme, 403 HOUSEKEEPING et AUDITOR, 200 RECEPTION et MANAGER', async () => {
  const app = buildApp();
  const server = app.listen(0);
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}/api/ocr`;
  const signer = createSessionSigner(SECRET);

  const payload = {
    imageBase64: Buffer.from('fake-image-bytes').toString('base64'),
    mimeType: 'image/png',
    languages: ['fr'],
    docHint: 'invoice',
  };

  try {
    // 1. Anonyme -> 401 (POST et status)
    const anon = await fetch(`${baseUrl}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
    assert.equal(anon.status, 401);

    const anonStatus = await fetch(`${baseUrl}/status`);
    assert.equal(anonStatus.status, 401);

    // 2. HOUSEKEEPING / AUDITOR -> 403
    for (const [uid, role] of [
      [3, 'HOUSEKEEPING'],
      [4, 'AUDITOR'],
    ] as Array<[number, UserRole]>) {
      const res = await fetch(`${baseUrl}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${tokenFor(signer, uid, role)}`,
        },
        body: JSON.stringify(payload),
      });
      assert.equal(res.status, 403, `${role} doit etre 403 sur /api/ocr`);
    }

    // 3. RECEPTION et MANAGER -> 200
    for (const [uid, role] of [
      [2, 'RECEPTION'],
      [1, 'MANAGER'],
    ] as Array<[number, UserRole]>) {
      const res = await fetch(`${baseUrl}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${tokenFor(signer, uid, role)}`,
        },
        body: JSON.stringify(payload),
      });
      assert.equal(res.status, 200, `${role} doit etre autorise sur /api/ocr`);
      const json = (await res.json()) as { ok: boolean; offline: boolean; result: unknown };
      assert.equal(json.ok, true);
      assert.equal(json.offline, true);
      assert.ok(json.result);
    }
  } finally {
    server.close();
  }
});

test('a2) /api/ocr : limite stricte de payload et rate-limit dedie', async () => {
  const app = buildApp();
  const server = app.listen(0);
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}/api/ocr`;
  const signer = createSessionSigner(SECRET);
  const headers = {
    'content-type': 'application/json',
    authorization: `Bearer ${tokenFor(signer, 1, 'MANAGER')}`,
  };

  try {
    // Payload au-dela de la limite base64 -> 413
    const tooBig = {
      imageBase64: 'A'.repeat(MAX_OCR_BASE64_BYTES + 1024),
      mimeType: 'image/png',
    };
    const big = await fetch(`${baseUrl}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(tooBig),
    });
    assert.equal(big.status, 413);

    // MIME non supporte -> 400
    const badMime = await fetch(`${baseUrl}`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ imageBase64: 'Zm9v', mimeType: 'application/pdf' }),
    });
    assert.equal(badMime.status, 400);

    // Rate-limit : au-dela de 12 requetes dans la fenetre -> 429
    let lastStatus = 0;
    for (let i = 0; i < 14; i += 1) {
      const res = await fetch(`${baseUrl}`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ imageBase64: 'Zm9v', mimeType: 'image/png' }),
      });
      lastStatus = res.status;
      if (lastStatus === 429) break;
    }
    assert.equal(lastStatus, 429, 'le rate-limit OCR doit renvoyer 429');
  } finally {
    server.close();
  }
});

test('a3) /api/ocr/status expose mrzReady=true avec eng.traineddata local et 503 si langue absente', async () => {
  const signer = createSessionSigner(SECRET);
  const app = express();
  app.use('/api/ocr', express.json({ limit: '3mb' }));
  app.use('/api/ocr', createOcrRouter(signer));
  const server = app.listen(0);
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}/api/ocr`;
  const headers = {
    'content-type': 'application/json',
    authorization: `Bearer ${tokenFor(signer, 2, 'RECEPTION')}`,
  };

  try {
    const statusRes = await fetch(`${baseUrl}/status`, { headers });
    assert.equal(statusRes.status, 200);
    const statusJson = (await statusRes.json()) as {
      ok: boolean;
      offline: boolean;
      mrzReady: boolean;
      models: { en: boolean; fr: boolean; ar: boolean };
    };
    assert.equal(statusJson.ok, true);
    assert.equal(statusJson.offline, true);
    assert.equal(statusJson.mrzReady, true, 'eng.traineddata doit etre present dans ocr-tessdata/');
    assert.equal(statusJson.models.en, true);

    if (!statusJson.models.ar) {
      const missingRes = await fetch(`${baseUrl}`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          imageBase64: Buffer.from('fake').toString('base64'),
          mimeType: 'image/png',
          languages: ['ar'],
          docHint: 'identity',
        }),
      });
      assert.equal(missingRes.status, 503);
      const missingJson = (await missingRes.json()) as { error: string };
      assert.equal(missingJson.error, 'OCR_MODEL_MISSING');
    }
  } finally {
    server.close();
  }
});

