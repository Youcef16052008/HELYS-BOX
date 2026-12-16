import { Router } from 'express';
import type { Request, Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Tesseract from 'tesseract.js';
import { parseStructuredFieldsFromRawText } from '../../core/ocr/ocr-parser.ts';
import { createAuthMiddleware } from './session-auth.ts';
import type { AuthedRequest, SessionSigner } from './session-auth.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..', '..');
const TESS_DATA_DIR = path.resolve(PROJECT_ROOT, 'ocr-tessdata');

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
}

function checkOfflineModels() {
  return {
    fr: fs.existsSync(path.join(TESS_DATA_DIR, 'fra.traineddata')),
    ar: fs.existsSync(path.join(TESS_DATA_DIR, 'ara.traineddata')),
    en: fs.existsSync(path.join(TESS_DATA_DIR, 'eng.traineddata')),
  };
}

async function runOfflineTesseractOcr(
  imageBase64: string,
  languages: string[],
  docHint: string
): Promise<OcrRunResult> {
  const tessLangs = [...new Set(languages.map((l) => TESS_LANG_MAP[l]).filter(Boolean))];
  const selectedLangs = tessLangs.length ? tessLangs : ['fra', 'ara', 'eng'];
  const missing = selectedLangs.filter(
    (code) => !fs.existsSync(path.join(TESS_DATA_DIR, `${code}.traineddata`))
  );
  if (missing.length > 0) {
    const err = new Error(`OCR_MODEL_MISSING: ${missing.join(', ')}`);
    (err as Error & { code?: string }).code = 'OCR_MODEL_MISSING';
    throw err;
  }

  const langCombo = selectedLangs.join('+');
  const buffer = Buffer.from(imageBase64, 'base64');

  const worker = await Tesseract.createWorker(langCombo, 1, {
    langPath: TESS_DATA_DIR,
    cachePath: TESS_DATA_DIR,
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
  const runOcr = options?.runOcr ?? runOfflineTesseractOcr;
  const rateMax = options?.rateLimitMax ?? OCR_MAX_REQUESTS_PER_WINDOW;
  const rateWindowMs = options?.rateLimitWindowMs ?? OCR_RATE_WINDOW_MS;
  const buckets = new Map<string, number[]>();

  function rateLimit(req: AuthedRequest, res: Response, next: () => void): void {
    const now = Date.now();
    const key = `${req.ip ?? 'local'}:${req.actor?.userId ?? 'anon'}`;
    const entries = (buckets.get(key) ?? []).filter((ts) => now - ts < rateWindowMs);
    if (entries.length >= rateMax) {
      res.status(429).json({
        error: 'OCR_RATE_LIMITED',
        message: 'Trop de requetes OCR. Patientez avant de relancer un scan.',
      });
      return;
    }
    entries.push(now);
    buckets.set(key, entries);
    next();
  }

  const OCR_ROLES = ['ADMIN', 'MANAGER', 'RECEPTION'] as const;

  router.get(
    '/status',
    requireAuth,
    requireRoles(...OCR_ROLES),
    (_req: Request, res: Response) => {
      const models = checkOfflineModels();
      res.json({
        ok: true,
        offline: true,
        engine: 'tesseract',
        languages: ['fr', 'ar', 'en'],
        modelsReady: models.fr && models.ar && models.en,
        mrzReady: models.en,
        models,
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

        const rawLangs = Array.isArray(body.languages) ? body.languages : ['fr', 'ar', 'en'];
        const languages = rawLangs
          .map((l) => String(l).toLowerCase())
          .filter((l) => ALLOWED_LANGUAGES.has(l));
        if (!languages.length) languages.push('fr', 'ar', 'en');

        const docHint =
          typeof body.docHint === 'string' && ALLOWED_HINTS.has(body.docHint) ? body.docHint : 'auto';

        const started = Date.now();
        const parsed = await runOcr(strippedBase64, languages, docHint);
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
