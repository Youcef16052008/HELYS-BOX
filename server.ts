import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { bootstrapRuntimeDatabase, resolveRuntimeSessionSecret } from './infra/db/dev-runtime.ts';
import { createHelysApiBundle } from './infra/api/core-v2-app.ts';
import { createOcrRouter } from './infra/api/ocr-router.ts';
import { createPublicBookingRouter } from './infra/api/public-booking-router.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DIYAFA_DIR = path.resolve(__dirname, 'diyafa');
const DIYAFA_DIST = path.resolve(DIYAFA_DIR, 'dist');

async function createAppServer() {
  const app = express();
  app.disable('x-powered-by');
  if (process.env.HELYS_TRUST_PROXY === 'true') {
    app.set('trust proxy', 1);
  }

  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'geolocation=(), microphone=()');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; font-src 'self' data:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; script-src 'self'; connect-src 'self'"
    );
    next();
  });

  const sessionSecret = resolveRuntimeSessionSecret();
  const coreDb = bootstrapRuntimeDatabase();
  const { v2Router, apiAliasRouter, signer } = createHelysApiBundle(coreDb, { sessionSecret });

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      deployMode: process.env.HELYS_DEPLOY_MODE ?? 'local-box',
      timestamp: new Date().toISOString(),
    });
  });

  // OCR: limite 6mb + verification magic bytes dans ocr-router
  app.use('/api/ocr', express.json({ limit: '6mb' }));
  app.use('/api/ocr', createOcrRouter(signer));

  // API publique moteur de reservation direct .dz + webhooks paiement (rate-limited)
  app.use('/api/public', express.json({ limit: '512kb' }), createPublicBookingRouter(coreDb));

  // API metier: limite stricte 1mb
  app.use('/api/v2', express.json({ limit: '1mb' }), v2Router);
  app.use('/api', express.json({ limit: '1mb' }), apiAliasRouter);

  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const localVitePath = path.resolve(DIYAFA_DIR, 'node_modules/vite/dist/node/index.js');
    const viteMod = fs.existsSync(localVitePath)
      ? await import(pathToFileURL(localVitePath).href)
      : await import('vite');
    const vite = await viteMod.createServer({
      root: DIYAFA_DIR,
      configFile: path.resolve(DIYAFA_DIR, 'vite.config.js'),
      server: {
        middlewareMode: true,
        hmr: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(DIYAFA_DIST));
    app.use((_req: Request, res: Response) => {
      res.sendFile(path.resolve(DIYAFA_DIST, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(
      `[HELYS PMS] Offline-ready server running on http://0.0.0.0:${port} (${isProd ? 'production' : 'dev'}, mode=${process.env.HELYS_DEPLOY_MODE ?? 'local-box'})`
    );
  });
}

createAppServer().catch((err) => {
  console.error('[HELYS PMS] Fatal startup error:', err);
  process.exit(1);
});
