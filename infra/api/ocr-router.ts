import { Router } from 'express';
import type { Request, Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Tesseract from 'tesseract.js';
import { parseStructuredFieldsFromRawText } from '../../core/ocr/ocr-parser.ts';
import { createAuthMiddleware } from './session-auth.ts';
import type { AuthedRequest, SessionSigner } from './session-auth.ts';
import { createBoundedRateLimiter } from './rate-limit.ts';

function hasValidImageMagicBytes(buf: Buffer): boolean {
  if (buf.length < 12) return false;
  // PNG: 89 50 4E 47
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return true;
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return true;
  // WebP: RIFF....WEBP
  if (
    buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 &&
    buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50
  ) return true;
  // GIF: GIF8
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) return true;
  // BMP: BM
  if (buf[0] === 0x42 && buf[1] === 0x4d) return true;
  return false;
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..', '..');

const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/bmp',
]);

const ALLOWED_LANGUAGES = new Set(['fr', 'ar', 'en']);
const ALLOWED_HINTS = new Set([
  'auto',
  'invoice',
  'identity',
  'company',
  'reservation',
  'compliance',
  'stock',
  'maintenance',
  'hotel',
]);

const TESS_LANG_MAP: Record<string, string> = {
  fr: 'fra',
  ar: 'ara',
  en: 'eng',
};

/** Limite stricte : 4 MB de fichier binaire (~5,6 MB de base64) pour borner l'abus CPU/RAM sur le LAN. */
export const MAX_OCR_FILE_BYTES = 4 * 1024 * 1024;
export const MAX_OCR_BASE64_BYTES = Math.ceil((MAX_OCR_FILE_BYTES * 4) / 3) + 4096;

const OCR_RATE_WINDOW_MS = 60_000;
const OCR_MAX_REQUESTS_PER_WINDOW = 12;

type OcrRunResult = ReturnType<typeof parseStructuredFieldsFromRawText>;

export interface OcrRouterOptions {
  readonly runOcr?: (imageBase64: string, languages: string[], docHint: string) => Promise<OcrRunResult>;
  readonly rateLimitMax?: number;
  readonly rateLimitWindowMs?: number;
  readonly tessDataDir?: string;
  /** Télécharge les modèles manquants depuis le réseau (désactivé par défaut : comportement fail-closed). */
  readonly autoProvision?: boolean;
  readonly tessdataBaseUrl?: string;
}

const TESS_DATA_DIR_DEFAULT = path.resolve(PROJECT_ROOT, 'ocr-tessdata');
const TESSDATA_MODEL_CODES = ['fra', 'ara', 'eng'] as const;
const TESSDATA_BASE_URL_DEFAULT = 'https://github.com/tesseract-ocr/tessdata_fast/raw/main';
const PROVISION_TIMEOUT_MS = 30_000;

function checkOfflineModels(dir: string): { fr: boolean; ar: boolean; en: boolean } {
  return {
    fr: fs.existsSync(path.join(dir, 'fra.traineddata')),
    ar: fs.existsSync(path.join(dir, 'ara.traineddata')),
    en: fs.existsSync(path.join(dir, 'eng.traineddata')),
  };
}

function missingModels(dir: string): string[] {
  return TESSDATA_MODEL_CODES.filter((code) => !fs.existsSync(path.join(dir, `${code}.traineddata`)));
}

/**
 * Télécharge les modèles Tesseract manquants (tessdata_fast). Aucun modèle n'est
 * généré ni falsifié : on écrit seulement les binaires téléchargés, atomiquement.
 * Échoue fermetement en renvoyant les codes encore manquants.
 */
async function provisionTraineddata(
  dir: string,
  baseUrl: string
): Promise<{ missing: string[]; downloaded: string[] }> {
  fs.mkdirSync(dir, { recursive: true });
  const downloaded: string[] = [];
  const missing: string[] = [];

  for (const code of TESSDATA_MODEL_CODES) {
    const target = path.join(dir, `${code}.traineddata`);
    if (fs.existsSync(target)) continue;
    const url = `${baseUrl.replace(/\/+$/, '')}/${code}.traineddata`;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(PROVISION_TIMEOUT_MS) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.byteLength < 1024 * 1024) throw new Error('reponse trop courte (pas un traineddata)');
      const tmp = `${target}.tmp-${process.pid}-${downloaded.length}`;
      fs.writeFileSync(tmp, buf);
      fs.renameSync(tmp, target);
      downloaded.push(code);
    } catch {
      missing.push(code);
    }
  }

  return { missing, downloaded };
}

async function ensureModels(
  dir: string,
  autoProvision: boolean,
  baseUrl: string
): Promise<{ models: { fr: boolean; ar: boolean; en: boolean }; missing: string[]; downloaded: string[] }> {
  const models = checkOfflineModels(dir);
  const missing = missingModels(dir);
  if (missing.length === 0) return { models, missing, downloaded: [] };
  if (!autoProvision) return { models, missing, downloaded: [] };

  const result = await provisionTraineddata(dir, baseUrl);
  const refreshed = checkOfflineModels(dir);
  return { models: refreshed, missing: missingModels(dir), downloaded: result.downloaded };
}

async function runOfflineTesseractOcr(
  imageBase64: string,
  languages: string[],
  docHint: string,
  tessDataDir: string = TESS_DATA_DIR_DEFAULT
): Promise<OcrRunResult> {
  const tessLangs = [...new Set(languages.map((l) => TESS_LANG_MAP[l]).filter(Boolean))];
  const selectedLangs = tessLangs.length ? tessLangs : ['fra', 'ara', 'eng'];
  const missing = selectedLangs.filter(
    (code) => !fs.existsSync(path.join(tessDataDir, `${code}.traineddata`))
  );
  if (missing.length > 0) {
    const err = new Error(`OCR_MODEL_MISSING: ${missing.join(', ')}`);
    (err as Error & { code?: string }).code = 'OCR_MODEL_MISSING';
    throw err;
  }

  const langCombo = selectedLangs.join('+');
  const buffer = Buffer.from(imageBase64, 'base64');

  const worker = await Tesseract.createWorker(langCombo, 1, {
    langPath: tessDataDir,
    cachePath: tessDataDir,
    cacheMethod: 'readOnly',
    gzip: false,
    logger: () => {},
  });
  try {
    const { data } = await worker.recognize(buffer);
    const rawText = String(data?.text || '').trim();
    const score = Number(data?.confidence || 0);
    const confidence = score >= 75 ? 'high' : score >= 45 ? 'medium' : 'low';
    return parseStructuredFieldsFromRawText(rawText, docHint, confidence);
  } finally {
    await worker.terminate();
  }
}

export function createOcrRouter(signer: SessionSigner, options?: OcrRouterOptions): Router {
  const router = Router();
  const { requireAuth, requireRoles } = createAuthMiddleware(signer);
  const tessDataDir = options?.tessDataDir ?? TESS_DATA_DIR_DEFAULT;
  const autoProvision = options?.autoProvision ?? process.env.HELYS_OCR_AUTO_PROVISION === '1';
  const tessdataBaseUrl = options?.tessdataBaseUrl ?? TESSDATA_BASE_URL_DEFAULT;
  const runOcr =
    options?.runOcr ?? ((image: string, languages: string[], hint: string) =>
      runOfflineTesseractOcr(image, languages, hint, tessDataDir));
  const rateMax = options?.rateLimitMax ?? OCR_MAX_REQUESTS_PER_WINDOW;
  const rateWindowMs = options?.rateLimitWindowMs ?? OCR_RATE_WINDOW_MS;
  const limiter = createBoundedRateLimiter(rateWindowMs, rateMax);
  let ocrQueue: Promise<unknown> = Promise.resolve();

  const runOcrSerialized = (image: string, languages: string[], hint: string): Promise<OcrRunResult> => {
    const job = ocrQueue.then(() => runOcr(image, languages, hint));
    ocrQueue = job.catch(() => {});
    return job;
  };

  const modelHint = (missing: string[]): string =>
    `Modèles OCR manquants : ${missing.join(', ')}. ` +
    'Placez fra.traineddata / ara.traineddata / eng.traineddata dans ocr-tessdata/ ' +
    '(tessdata_fast) ou définissez HELYS_OCR_AUTO_PROVISION=1 pour un téléchargement automatique ' +
    'si le poste a accès au réseau. Hors ligne, l’OCR refuse explicitement au lieu d’affaiblir la donnée.';

  function rateLimit(req: AuthedRequest, res: Response, next: () => void): void {
    const key = `${req.ip ?? 'local'}:${req.actor?.userId ?? 'anon'}`;
    if (limiter.isThrottled(key)) {
      res.status(429).json({
        error: 'OCR_RATE_LIMITED',
        message: 'Trop de requetes OCR. Patientez avant de relancer un scan.',
      });
      return;
    }
    limiter.record(key);
    next();
  }

  const OCR_ROLES = ['ADMIN', 'MANAGER', 'RECEPTION'] as const;

  router.get(
    '/status',
    requireAuth,
    requireRoles(...OCR_ROLES),
    async (_req: Request, res: Response) => {
      const ensured = await ensureModels(tessDataDir, autoProvision, tessdataBaseUrl);
      const models = ensured.models;
      const missing = ensured.missing;
      res.json({
        ok: true,
        offline: true,
        engine: 'tesseract',
        languages: ['fr', 'ar', 'en'],
        modelsReady: models.fr && models.ar && models.en,
        mrzReady: models.en,
        models,
        autoProvision,
        missingModels: missing,
        hint: missing.length > 0 ? modelHint(missing) : undefined,
      });
    }
  );

  router.post(
    '/',
    requireAuth,
    requireRoles(...OCR_ROLES),
    rateLimit,
    async (req: AuthedRequest, res: Response) => {
      try {
        const body = (req.body || {}) as {
          imageBase64?: unknown;
          mimeType?: unknown;
          languages?: unknown;
          docHint?: unknown;
        };

        const rawBase64 = typeof body.imageBase64 === 'string' ? body.imageBase64.trim() : '';
        const strippedBase64 = rawBase64.includes(',') ? rawBase64.split(',').pop() || '' : rawBase64;
        const mimeType = typeof body.mimeType === 'string' ? body.mimeType.trim().toLowerCase() : '';

        if (!strippedBase64) {
          res.status(400).json({ error: 'MISSING_IMAGE', message: 'Image data is required.' });
          return;
        }
        if (strippedBase64.length > MAX_OCR_BASE64_BYTES) {
          res.status(413).json({
            error: 'FILE_TOO_LARGE',
            message: 'Image exceeds the 4 MB limit for OCR.',
          });
          return;
        }
        if (!ALLOWED_MIME_TYPES.has(mimeType)) {
          res.status(400).json({
            error: 'UNSUPPORTED_MIME',
            message: 'Unsupported format. Please use a JPG, PNG, WebP, GIF, or BMP image.',
          });
          return;
        }
        const imgBuffer = Buffer.from(strippedBase64, 'base64');
        if (!hasValidImageMagicBytes(imgBuffer)) {
          res.status(400).json({
            error: 'INVALID_IMAGE_MAGIC_BYTES',
            message: 'Signature binaire image invalide (PNG, JPEG, WebP, GIF ou BMP requis).',
          });
          return;
        }

        const rawLangs = Array.isArray(body.languages) ? body.languages : ['fr', 'ar', 'en'];
        const languages = rawLangs
          .map((l) => String(l).toLowerCase())
          .filter((l) => ALLOWED_LANGUAGES.has(l));
        if (!languages.length) languages.push('fr', 'ar', 'en');

        const docHint =
          typeof body.docHint === 'string' && ALLOWED_HINTS.has(body.docHint) ? body.docHint : 'auto';

        const started = Date.now();
        const ensured = await ensureModels(tessDataDir, autoProvision, tessdataBaseUrl);
        if (ensured.missing.length > 0) {
          res.status(503).json({ error: 'OCR_MODEL_MISSING', message: modelHint(ensured.missing) });
          return;
        }
        const parsed = await runOcrSerialized(strippedBase64, languages, docHint);
        const durationMs = Date.now() - started;

        res.json({
          ok: true,
          offline: true,
          engine: 'tesseract',
          durationMs,
          result: parsed,
        });
      } catch (err: unknown) {
        if ((err as { code?: string })?.code === 'OCR_MODEL_MISSING') {
          res.status(503).json({
            error: 'OCR_MODEL_MISSING',
            message: 'Modèle OCR local introuvable dans ocr-tessdata/.',
          });
          return;
        }
        console.error('[HELYS Offline OCR Error]', err);
        res.status(500).json({
          error: 'OCR_FAILED',
          message: 'Could not extract text from this image. Please try a clearer photo.',
        });
      }
    }
  );

  return router;
}
