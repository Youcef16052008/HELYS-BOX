const { app, BrowserWindow, ipcMain, shell } = require('electron')
const crypto = require('crypto')
const fs = require('fs')
const http = require('http')
const https = require('https')
const os = require('os')
const path = require('path')
const { createHotelDatabase } = require('./database.cjs')
const {
  isSafeExternalUrl,
  validateRemoteFetchUrl,
  isValidEmail,
  sanitizeHeaderValue,
  buildSafeEml,
  safeTempEmlPath,
} = require('./security.cjs')

/** Keep hotel data from Diyafa / ILVANCE / HELYS installs. */
function keepUserData() {
  try {
    const roaming = app.getPath('appData')
    const dirs = ['HELYS', 'ILVANCE', 'Diyafa'].map((n) => path.join(roaming, n))
    const hotel = (dir) => path.join(dir, 'diyafa-hotel.json')
    const database = (dir) => path.join(dir, 'HELYS.sqlite')
    for (const dir of dirs) {
      if (fs.existsSync(database(dir))) {
        app.setPath('userData', dir)
        return
      }
    }
    for (const dir of dirs) {
      if (fs.existsSync(hotel(dir))) {
        app.setPath('userData', dir)
        return
      }
    }
    for (const dir of dirs) {
      if (fs.existsSync(path.join(dir, 'Local Storage'))) {
        app.setPath('userData', dir)
        return
      }
    }
    if (fs.existsSync(dirs[2])) app.setPath('userData', dirs[2])
  } catch { /* default folder */ }
}
keepUserData()

/** Windows 7 = 6.1, 8 = 6.2, 8.1 = 6.3 */
function isWindows7or8() {
  if (process.platform !== 'win32') return false
  const major = Number(String(os.release()).split('.')[0])
  return major < 10
}

if (isWindows7or8()) {
  app.disableHardwareAcceleration()
}

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    const w = BrowserWindow.getAllWindows()[0]
    if (!w) return
    if (w.isMinimized()) w.restore()
    w.focus()
  })
}

function hotelFile() {
  return path.join(app.getPath('userData'), 'HELYS.sqlite')
}

function legacyHotelFile() {
  return path.join(app.getPath('userData'), 'diyafa-hotel.json')
}

const hotelDatabase = createHotelDatabase({
  filePath: hotelFile(),
  legacyPath: legacyHotelFile(),
  wasmPath: app.isPackaged
    ? path.join(process.resourcesPath, 'sql-wasm.wasm')
    : path.join(__dirname, '../node_modules/sql.js/dist/sql-wasm.wasm'),
})

const SYNC_PORT = 17432
const MAX_SYNC_BYTES = 40 * 1024 * 1024
const MAX_ICAL_BYTES = 5 * 1024 * 1024
const MAX_SYNC_FAIL_ENTRIES = 1000
let syncServer = null
let syncCode = ''
const syncFails = new Map()

function lanIps() {
  const out = []
  const nets = os.networkInterfaces() || {}
  for (const list of Object.values(nets)) {
    for (const n of list || []) {
      if (n.family !== 'IPv4' && n.family !== 4) continue
      if (n.internal) continue
      out.push(n.address)
    }
  }
  return out
}

function codeOk(sent, real) {
  const s = String(sent || '')
  const r = String(real || '')
  if (s.length < 6 || s.length !== r.length) return false
  try {
    return crypto.timingSafeEqual(Buffer.from(s), Buffer.from(r))
  } catch {
    return false
  }
}

function blocked(ip) {
  const row = syncFails.get(ip)
  if (!row) return false
  if (row.until && Date.now() < row.until) return true
  if (row.until && Date.now() >= row.until) syncFails.delete(ip)
  return false
}

function failAuth(ip) {
  const now = Date.now()
  if (syncFails.size >= MAX_SYNC_FAIL_ENTRIES && !syncFails.has(ip)) {
    for (const [k, v] of syncFails) {
      if (v.until && now >= v.until) syncFails.delete(k)
    }
    if (syncFails.size >= MAX_SYNC_FAIL_ENTRIES) {
      const oldest = syncFails.keys().next().value
      if (oldest !== undefined) syncFails.delete(oldest)
    }
  }
  const row = syncFails.get(ip) || { n: 0, until: 0 }
  row.n += 1
  if (row.n >= 8) row.until = now + 60 * 1000
  syncFails.set(ip, row)
}

function clearAuthFails(ip) {
  syncFails.delete(ip)
}

function stopHub() {
  if (!syncServer) return
  try { syncServer.close() } catch { /* ignore */ }
  syncServer = null
  syncCode = ''
}

function startHub(code) {
  stopHub()
  const c = String(code || '').replace(/\D/g, '')
  if (c.length < 6) return { ok: false }
  syncCode = c
  let hubRev = 1
  const server = http.createServer((req, res) => {
    const ip = String(req.socket.remoteAddress || '')
    res.setHeader('X-HELYS', '1')
    if (blocked(ip)) {
      res.writeHead(429)
      res.end()
      return
    }
    if (req.method === 'OPTIONS') {
      res.writeHead(204)
      res.end()
      return
    }
    const reqUrl = String(req.url || '/')
    const cleanPath = reqUrl.split('?')[0]
    if (req.method === 'GET' && cleanPath === '/mobile') {
      res.writeHead(302, { Location: '/?mobile=ops' })
      res.end()
      return
    }
    if (req.method === 'GET' && cleanPath !== '/hotel') {
      const distDir = path.resolve(__dirname, '../dist')
      const rel = cleanPath === '/' ? 'index.html' : cleanPath.replace(/^\/+/, '')
      const target = path.resolve(distDir, rel)
      if (target === distDir || target.startsWith(distDir + path.sep)) {
        try {
          if (fs.existsSync(target) && fs.statSync(target).isFile()) {
            const ext = path.extname(target).toLowerCase()
            const mime = {
              '.html': 'text/html; charset=utf-8',
              '.js': 'application/javascript; charset=utf-8',
              '.css': 'text/css; charset=utf-8',
              '.svg': 'image/svg+xml',
              '.png': 'image/png',
              '.woff2': 'font/woff2',
              '.json': 'application/json; charset=utf-8',
            }[ext] || 'application/octet-stream'
            res.writeHead(200, { 'Content-Type': mime })
            fs.createReadStream(target).pipe(res)
            return
          }
        } catch { /* fall through */ }
      }
    }
    const sent = String(req.headers['x-helys-code'] || req.headers['x-ilvance-code'] || '')
    if (!codeOk(sent, syncCode)) {
      failAuth(ip)
      res.writeHead(401)
      res.end()
      return
    }
    clearAuthFails(ip)
    if (req.method === 'GET' && cleanPath === '/hotel') {
      hotelDatabase.load().then((json) => {
        if (!json) {
          res.writeHead(404)
          res.end()
          return
        }
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'X-Helys-Rev': String(hubRev),
        })
        res.end(json)
      }).catch(() => {
        res.writeHead(500)
        res.end()
      })
      return
    }
    if ((req.method === 'PUT' || req.method === 'POST') && cleanPath === '/hotel') {
      const clientRevRaw = req.headers['x-helys-rev']
      const clientRev = clientRevRaw != null ? Number(clientRevRaw) : 0
      const chunks = []
      let totalBytes = 0
      let aborted = false
      req.on('error', () => { aborted = true })
      req.on('data', (ch) => {
        if (aborted) return
        const buf = Buffer.isBuffer(ch) ? ch : Buffer.from(ch)
        totalBytes += buf.length
        if (totalBytes > MAX_SYNC_BYTES) {
          aborted = true
          res.writeHead(413)
          res.end()
          req.destroy()
          return
        }
        chunks.push(buf)
      })
      req.on('end', async () => {
        if (aborted) return
        try {
          if (Number.isInteger(clientRev) && clientRev > 0 && clientRev !== hubRev) {
            const latest = await hotelDatabase.load()
            res.writeHead(409, {
              'Content-Type': 'application/json; charset=utf-8',
              'X-Helys-Rev': String(hubRev),
            })
            res.end(latest || '{}')
            return
          }
          const body = Buffer.concat(chunks).toString('utf8')
          const saved = await hotelDatabase.save(body)
          if (!saved) {
            res.writeHead(400)
            res.end()
            return
          }
          hubRev += 1
          res.writeHead(200, { 'X-Helys-Rev': String(hubRev) })
          res.end('ok')
        } catch {
          if (!res.headersSent) {
            res.writeHead(500)
            res.end()
          }
        }
      })
      return
    }
    res.writeHead(404)
    res.end()
  })
  server.on('error', () => {
    if (syncServer === server) {
      syncServer = null
      syncCode = ''
    }
  })
  syncServer = server
  server.listen(SYNC_PORT, '0.0.0.0')
  return { ok: true, port: SYNC_PORT, ips: lanIps() }
}

function nodeHttp(method, host, code, body, requestPath = '/hotel') {
  return new Promise((resolve) => {
    const h = String(host || '').replace(/^https?:\/\//, '').split('/')[0].split(':')[0]
    if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(h) && h !== 'localhost') {
      resolve({ ok: false })
      return
    }
    const req = http.request({
      host: h,
      port: SYNC_PORT,
      path: requestPath,
      method,
      timeout: 8000,
      headers: {
        'X-HELYS-Code': String(code || ''),
        'X-ILVANCE-Code': String(code || ''),
        'User-Agent': 'HELYS/1.0',
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body || ''),
      },
    }, (res) => {
      const chunks = []
      let totalBytes = 0
      res.on('data', (c) => {
        const buf = Buffer.isBuffer(c) ? c : Buffer.from(c)
        totalBytes += buf.length
        if (totalBytes > MAX_SYNC_BYTES) {
          req.destroy()
          resolve({ ok: false })
          return
        }
        chunks.push(buf)
      })
      res.on('end', () => {
        const rev = Number(res.headers['x-helys-rev']) || 0
        const text = Buffer.concat(chunks).toString('utf8')
        if (res.statusCode === 200) resolve({ ok: true, text, rev })
        else resolve({ ok: false, status: res.statusCode, text, rev })
      })
    })
    req.on('error', () => resolve({ ok: false }))
    req.on('timeout', () => { req.destroy(); resolve({ ok: false }) })
    if (body) req.write(body)
    req.end()
  })
}

async function fetchText(url, hops = 0) {
  if (hops > 5) throw new Error('redirect')
  const { parsed, addresses } = await validateRemoteFetchUrl(url)
  const resolved = addresses[0]
  const lib = parsed.protocol === 'https:' ? https : http
  return new Promise((resolve, reject) => {
    let settled = false
    const done = (err, val) => {
      if (settled) return
      settled = true
      if (err) reject(err)
      else resolve(val)
    }
    const req = lib.get(parsed.href, {
      timeout: 20000,
      headers: { 'User-Agent': 'HELYS/1.0' },
      lookup: (_hostname, opts, cb) => {
        if (typeof opts === 'function') {
          opts(null, resolved.address, resolved.family)
        } else if (opts && opts.all) {
          cb(null, addresses)
        } else {
          cb(null, resolved.address, resolved.family)
        }
      },
    }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume()
        let next
        try {
          next = new URL(res.headers.location, parsed.href).href
        } catch {
          done(new Error('invalid_redirect'))
          return
        }
        fetchText(next, hops + 1).then((v) => done(null, v), (e) => done(e))
        return
      }
      if (res.statusCode && res.statusCode >= 400) {
        res.resume()
        done(new Error(String(res.statusCode)))
        return
      }
      const chunks = []
      let totalBytes = 0
      res.on('data', (c) => {
        const buf = Buffer.isBuffer(c) ? c : Buffer.from(c)
        totalBytes += buf.length
        if (totalBytes > MAX_ICAL_BYTES) {
          req.destroy()
          done(new Error('too_large'))
          return
        }
        chunks.push(buf)
      })
      res.on('end', () => done(null, Buffer.concat(chunks).toString('utf8')))
      res.on('error', (e) => done(e))
    })
    req.on('timeout', () => {
      req.destroy()
      done(new Error('timeout'))
    })
    req.on('error', (e) => done(e))
  })
}

function registerDisk() {
  ipcMain.handle('ical:fetch', async (_e, url) => {
    if (!/^https?:\/\//i.test(String(url || '').trim())) return { ok: false }
    try {
      const text = await fetchText(String(url).trim())
      return { ok: true, text }
    } catch {
      return { ok: false }
    }
  })
  ipcMain.handle('disk:path', () => hotelDatabase.path())
  ipcMain.handle('disk:load', async () => {
    try {
      return await hotelDatabase.load()
    } catch {
      return null
    }
  })
  ipcMain.handle('disk:save', async (_e, json) => {
    try {
      return await hotelDatabase.save(json)
    } catch {
      return false
    }
  })
  ipcMain.handle('disk:backupDay', async (_e, json, day) => {
    if (typeof json !== 'string' || Buffer.byteLength(json, 'utf8') > MAX_SYNC_BYTES || !/^\d{4}-\d{2}-\d{2}$/.test(String(day || ''))) return false
    try {
      const dir = path.join(app.getPath('userData'), 'backups')
      fs.mkdirSync(dir, { recursive: true })
      fs.writeFileSync(path.join(dir, `diyafa-${day}.json`), json, 'utf8')
      return true
    } catch {
      return false
    }
  })
  ipcMain.handle('sync:ips', () => lanIps())
  ipcMain.handle('sync:startHub', (_e, code) => startHub(code))
  ipcMain.handle('sync:stopHub', () => { stopHub(); return true })
  ipcMain.handle('sync:status', () => ({ on: Boolean(syncServer), port: SYNC_PORT, ips: lanIps() }))
  ipcMain.handle('sync:pull', (_e, host, code) => nodeHttp('GET', host, code, ''))
  ipcMain.handle('sync:push', (_e, host, code, json) => {
    if (typeof json !== 'string' || Buffer.byteLength(json, 'utf8') > MAX_SYNC_BYTES) return { ok: false }
    return nodeHttp('PUT', host, code, json)
  })
  ipcMain.handle('mail:open', async (_e, msg) => {
    const to = sanitizeHeaderValue(msg?.to)
    if (!isValidEmail(to)) return { ok: false, err: 'bad' }
    const html = String(msg?.html || '')
    if (Buffer.byteLength(html, 'utf8') > 2 * 1024 * 1024) return { ok: false }
    const subject = sanitizeHeaderValue(msg?.subject || 'HELYS')
    const from = sanitizeHeaderValue(msg?.from)
    const eml = buildSafeEml({ to, from, subject, html })
    if (!eml) return { ok: false, err: 'bad' }
    try {
      const file = safeTempEmlPath(app.getPath('temp'), msg?.filename)
      fs.writeFileSync(file, eml, 'utf8')
      const err = await shell.openPath(file)
      if (!err) return { ok: true, via: 'eml' }
    } catch { /* mailto */ }
    try {
      const mailto = `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(subject)}`
      if (isSafeExternalUrl(mailto)) {
        await shell.openExternal(mailto)
        return { ok: true, via: 'mailto' }
      }
      return { ok: false }
    } catch {
      return { ok: false }
    }
  })
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 700,
    backgroundColor: '#0D1B2A',
    title: 'HELYS',
    icon: app.isPackaged
      ? path.join(__dirname, '../dist/logo.png')
      : path.join(__dirname, '../public/logo.png'),
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })
  win.once('ready-to-show', () => win.show())
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeExternalUrl(url)) {
      shell.openExternal(url)
    }
    return { action: 'deny' }
  })
  if (app.isPackaged) {
    win.loadFile(path.join(__dirname, '../dist/index.html'))
  } else {
    win.loadURL(process.env.DIYAFA_URL || 'http://127.0.0.1:5173')
  }
}

app.whenReady().then(() => {
  if (process.platform === 'win32') app.setAppUserModelId('dz.diyafa.app')
  registerDisk()
  createWindow()
})
app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow()
})
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
