import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { mkdirSync, mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, resolve } from 'node:path';
import { createOcrRouter, MAX_OCR_BASE64_BYTES } from './ocr-router.ts';
import { createSessionSigner } from './session-auth.ts';
import type { UserRole } from '../../core/operations/types.ts';

process.env.NODE_ENV = 'test';

const LOCAL_TMP_ROOT = resolve(process.cwd(), '.tmp-tests');
mkdirSync(LOCAL_TMP_ROOT, { recursive: true });
const PROJECT_ROOT = resolve(LOCAL_TMP_ROOT, '..');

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
    imageBase64: Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.from('fake-image-bytes'),
    ]).toString('base64'),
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

test('a3) /api/ocr/status reflète la réalité : modèles absents -> mrzReady=false + 503, présents -> mrzReady=true', async () => {
  const signer = createSessionSigner(SECRET);
  const headers = {
    'content-type': 'application/json',
    authorization: `Bearer ${tokenFor(signer, 2, 'RECEPTION')}`,
  };
  const PNG_1PX = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
  const payload = (languages: string[]) => ({
    imageBase64: PNG_1PX,
    mimeType: 'image/png',
    languages,
    docHint: 'identity',
  });

  // (1) Isolation : dossier vide, aucun téléchargement -> échec fermeté explicite.
  const emptyDir = mkdtempSync(join(LOCAL_TMP_ROOT, 'ocr-empty-'));
  const appEmpty = express();
  appEmpty.use('/api/ocr', express.json({ limit: '3mb' }));
  appEmpty.use('/api/ocr', createOcrRouter(signer, { tessDataDir: emptyDir, autoProvision: false }));
  const serverEmpty = appEmpty.listen(0);
  const { port: portEmpty } = serverEmpty.address() as AddressInfo;
  const baseEmpty = `http://127.0.0.1:${portEmpty}/api/ocr`;

  try {
    const statusRes = await fetch(`${baseEmpty}/status`, { headers });
    assert.equal(statusRes.status, 200);
    const statusJson = (await statusRes.json()) as {
      ok: boolean;
      offline: boolean;
      mrzReady: boolean;
      modelsReady: boolean;
      models: { en: boolean; fr: boolean; ar: boolean };
      missingModels: string[];
      hint?: string;
    };
    assert.equal(statusJson.ok, true);
    assert.equal(statusJson.offline, true);
    assert.equal(statusJson.mrzReady, false, 'sans eng.traineddata, mrzReady doit etre false');
    assert.equal(statusJson.modelsReady, false);
    assert.equal(statusJson.models.en, false);
    assert.ok(statusJson.missingModels.includes('eng'));
    assert.ok(statusJson.hint?.includes('ocr-tessdata'), 'le message doit indiquer comment fournir les modèles');

    for (const languages of [['ar'], ['fr', 'ar', 'en']]) {
      const res = await fetch(`${baseEmpty}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload(languages)),
      });
      assert.equal(res.status, 503, `OCR avec ${languages.join('+')} doit renvoyer 503 si le modèle manque`);
      const json = (await res.json()) as { error: string; message?: string };
      assert.equal(json.error, 'OCR_MODEL_MISSING');
      assert.ok(json.message?.includes('ocr-tessdata'));
    }
  } finally {
    serverEmpty.close();
  }

  // (2) Mode réel : on interroge le répertoire de modèles de l'environnement.
  const appReal = express();
  appReal.use('/api/ocr', express.json({ limit: '3mb' }));
  appReal.use('/api/ocr', createOcrRouter(signer, { autoProvision: false }));
  const serverReal = appReal.listen(0);
  const { port: portReal } = serverReal.address() as AddressInfo;
  const baseReal = `http://127.0.0.1:${portReal}/api/ocr`;

  try {
    const statusRes = await fetch(`${baseReal}/status`, { headers });
    assert.equal(statusRes.status, 200);
    const statusJson = (await statusRes.json()) as {
      mrzReady: boolean;
      modelsReady: boolean;
      models: { en: boolean; fr: boolean; ar: boolean };
      missingModels: string[];
    };
    assert.equal(statusJson.models.en, existsSync(resolve(PROJECT_ROOT, 'ocr-tessdata', 'eng.traineddata')));

    if (statusJson.modelsReady) {
      assert.equal(statusJson.mrzReady, true, 'eng.traineddata present -> mrzReady=true');
      const okScan = await fetch(`${baseReal}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload(['fr'])),
      });
      assert.equal(okScan.status, 200);
    } else {
      assert.equal(statusJson.mrzReady, false);
      const refused = await fetch(`${baseReal}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload(['en'])),
      });
      assert.equal(refused.status, 503);
      assert.equal(((await refused.json()) as { error: string }).error, 'OCR_MODEL_MISSING');
    }
  } finally {
    serverReal.close();
  }
});

test('a4) auto-provision : les modèles réels sont telecharges depuis une source locale et le statut passe a ready', async (t) => {
  const sourceDir = resolve(PROJECT_ROOT, 'ocr-tessdata');
  const hasRealModels = ['fra', 'ara', 'eng'].every((m) =>
    existsSync(resolve(sourceDir, `${m}.traineddata`))
  );
  if (!hasRealModels) {
    t.skip('aucun modele reel dans ocr-tessdata/ : provisionnement non verifie dans cet environnement');
    return;
  }

  const files: Record<string, Buffer> = {};
  for (const m of ['fra', 'ara', 'eng']) files[`/${m}.traineddata`] = readFileSync(resolve(sourceDir, `${m}.traineddata`));

  const server = createServer((req, res) => {
    const file = files[req.url ?? ''];
    if (!file) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
    res.end(file);
  });
  await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
  const { port } = server.address() as AddressInfo;

  const destDir = mkdtempSync(join(LOCAL_TMP_ROOT, 'ocr-provision-'));
  const signer = createSessionSigner(SECRET);
  const app = express();
  app.use('/api/ocr', express.json({ limit: '3mb' }));
  app.use(
    '/api/ocr',
    createOcrRouter(signer, {
      tessDataDir: destDir,
      autoProvision: true,
      tessdataBaseUrl: `http://127.0.0.1:${port}`,
    })
  );
  const httpServer = app.listen(0);
  const { port: appPort } = httpServer.address() as AddressInfo;

  try {
    const statusRes = await fetch(`http://127.0.0.1:${appPort}/api/ocr/status`, {
      headers: { authorization: `Bearer ${tokenFor(signer, 2, 'RECEPTION')}` },
    });
    assert.equal(statusRes.status, 200);
    const statusJson = (await statusRes.json()) as {
      mrzReady: boolean;
      modelsReady: boolean;
      downloaded?: string[];
      missingModels: string[];
    };
    assert.equal(statusJson.missingModels.length, 0);
    assert.equal(statusJson.mrzReady, true);
    assert.equal(statusJson.modelsReady, true);
    for (const m of ['fra', 'ara', 'eng']) {
      assert.ok(existsSync(resolve(destDir, `${m}.traineddata`)), `${m}.traineddata doit etre installe`);
    }
  } finally {
    httpServer.close();
    server.close();
  }
});

