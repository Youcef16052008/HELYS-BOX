import express from 'express'
import type { Request, Response } from 'express'
import path from 'node:path'
import fs from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { bootstrapRuntimeDatabase, resolveRuntimeSessionSecret } from './infra/db/dev-runtime.ts'
import { createHelysApiBundle } from './infra/api/core-v2-app.ts'
import { createOcrRouter } from './infra/api/ocr-router.ts'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const DIYAFA_DIR = path.resolve(__dirname, 'diyafa')
const DIYAFA_DIST = path.resolve(DIYAFA_DIR, 'dist')

async function createAppServer() {
  const app = express()
  app.disable('x-powered-by')

  // Production: fail-fast strict. Dev local: secret aleatoire persiste dans data/.dev-session-secret.
  const sessionSecret = resolveRuntimeSessionSecret()

  const coreDb = bootstrapRuntimeDatabase()
  const { v2Router, apiAliasRouter, signer } = createHelysApiBundle(coreDb, { sessionSecret })

  // OCR: JSON parser strict AVANT le parser global pour limiter l'abus CPU/ram sur le LAN.
  app.use('/api/ocr', express.json({ limit: '8mb' }))
  app.use('/api/ocr', createOcrRouter(signer))

  app.use(express.json({ limit: '16mb' }))
  app.use('/api/v2', v2Router)
  app.use('/api', apiAliasRouter)

  const isProd = process.env.NODE_ENV === 'production'

  if (!isProd) {
    const localVitePath = path.resolve(DIYAFA_DIR, 'node_modules/vite/dist/node/index.js')
    const viteMod = fs.existsSync(localVitePath)
      ? await import(pathToFileURL(localVitePath).href)
      : await import('vite')
    const vite = await viteMod.createServer({
      root: DIYAFA_DIR,
      configFile: path.resolve(DIYAFA_DIR, 'vite.config.js'),
      server: {
        middlewareMode: true,
        hmr: false,
      },
      appType: 'spa',
    })
    app.use(vite.middlewares)
  } else {
    app.use(express.static(DIYAFA_DIST))
    app.use((_req: Request, res: Response) => {
      res.sendFile(path.resolve(DIYAFA_DIST, 'index.html'))
    })
  }

  const port = Number(process.env.PORT) || 3000
  app.listen(port, '0.0.0.0', () => {
    console.log(`[HELYS PMS] Offline-ready server running on http://0.0.0.0:${port} (${isProd ? 'production' : 'dev'})`)
  })
}

createAppServer().catch((err) => {
  console.error('[HELYS PMS] Fatal startup error:', err)
  process.exit(1)
})
