const fs = require('fs')
const path = require('path')

function createHotelDatabase({ filePath, legacyPath, wasmPath, sqlLoader }) {
  let opening = null
  let database = null
  let opQueue = Promise.resolve()

  function enqueue(fn) {
    const next = opQueue.then(fn, fn)
    opQueue = next.catch(() => {})
    return next
  }

  function writeFile(db) {
    const folder = path.dirname(filePath)
    fs.mkdirSync(folder, { recursive: true })
    const tempPath = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`
    fs.writeFileSync(tempPath, Buffer.from(db.export()))
    try {
      fs.renameSync(tempPath, filePath)
    } catch (err) {
      try {
        fs.copyFileSync(tempPath, filePath)
        fs.unlinkSync(tempPath)
      } catch {
        try { fs.unlinkSync(tempPath) } catch { /* leave the original database intact */ }
        throw err
      }
    }
  }

  function readState(db) {
    const result = db.exec('SELECT payload FROM hotel_state WHERE id = 1')
    return result[0]?.values?.[0]?.[0] || null
  }

  function validHotel(data) {
    return Boolean(data && typeof data === 'object' && !Array.isArray(data) && data.settings && Array.isArray(data.rooms))
  }

  function writeState(db, data, raw) {
    const json = raw || JSON.stringify(data)
    db.run('BEGIN TRANSACTION')
    let insert
    try {
      db.run(
        'INSERT OR REPLACE INTO hotel_state (id, schema_version, payload, updated_at) VALUES (1, 1, ?, ?)',
        [json, new Date().toISOString()],
      )
      db.run('DELETE FROM hotel_records')
      insert = db.prepare(
        'INSERT INTO hotel_records (collection, record_id, position, payload) VALUES (?, ?, ?, ?)',
      )
      for (const [collection, rows] of Object.entries(data)) {
        if (!Array.isArray(rows)) continue
        rows.forEach((row, position) => {
          if (!row || typeof row !== 'object') return
          const id = row.id == null ? String(position) : String(row.id)
          insert.run([collection, id, position, JSON.stringify(row)])
        })
      }
      insert.free()
      insert = null
      db.run('COMMIT')
      writeFile(db)
      return true
    } catch (err) {
      try { insert?.free() } catch { /* ignore */ }
      try { db.run('ROLLBACK') } catch { /* ignore */ }
      throw err
    }
  }

  function tryOpenExisting(SQL, target) {
    if (!fs.existsSync(target)) return null
    try {
      const db = new SQL.Database(fs.readFileSync(target))
      db.exec('PRAGMA quick_check')
      return db
    } catch {
      try {
        const corruptCopy = `${target}.corrupt.${Date.now()}`
        fs.renameSync(target, corruptCopy)
      } catch { /* ignore */ }
      return null
    }
  }

  async function open() {
    if (database) return database
    if (opening) return opening
    opening = (async () => {
      const initSqlJs = sqlLoader || require('sql.js')
      const SQL = await initSqlJs({ locateFile: () => wasmPath })
      let db = tryOpenExisting(SQL, filePath)
      if (!db && fs.existsSync(`${filePath}.tmp`)) {
        try { fs.renameSync(`${filePath}.tmp`, filePath) } catch { /* temporary file may be unusable */ }
        db = tryOpenExisting(SQL, filePath)
      }
      if (!db) db = new SQL.Database()
      db.run(`
        CREATE TABLE IF NOT EXISTS hotel_state (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          schema_version INTEGER NOT NULL,
          payload TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS hotel_records (
          collection TEXT NOT NULL,
          record_id TEXT NOT NULL,
          position INTEGER NOT NULL,
          payload TEXT NOT NULL,
          PRIMARY KEY (collection, position)
        );
        CREATE INDEX IF NOT EXISTS idx_hotel_records_lookup
          ON hotel_records (collection, record_id);
      `)
      let current = readState(db)
      if (!current && legacyPath && fs.existsSync(legacyPath)) {
        try {
          const legacy = fs.readFileSync(legacyPath, 'utf8')
          const data = JSON.parse(legacy)
          if (validHotel(data)) {
            writeState(db, data, legacy)
            current = legacy
          }
        } catch { /* retain the legacy file if it cannot be migrated */ }
      }
      if (!fs.existsSync(filePath)) writeFile(db)
      database = db
      return database
    })()
    try {
      return await opening
    } catch (err) {
      opening = null
      throw err
    }
  }

  return {
    path: () => filePath,
    load: () => enqueue(async () => {
      const db = await open()
      return readState(db)
    }),
    save: (raw) => enqueue(async () => {
      if (typeof raw !== 'string' || Buffer.byteLength(raw, 'utf8') > 40 * 1024 * 1024) return false
      let data
      try { data = JSON.parse(raw) } catch { return false }
      if (!validHotel(data)) return false
      const db = await open()
      writeState(db, data, raw)
      return true
    }),
  }
}

module.exports = { createHotelDatabase }
