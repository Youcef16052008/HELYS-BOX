const dns = require('dns')
const net = require('net')
const path = require('path')

const ALLOWED_EXTERNAL_PROTOCOLS = new Set(['https:', 'http:', 'mailto:'])
const ALLOWED_FETCH_PROTOCOLS = new Set(['https:', 'http:'])

function isSafeExternalUrl(raw) {
  try {
    const parsed = new URL(String(raw || '').trim())
    return ALLOWED_EXTERNAL_PROTOCOLS.has(parsed.protocol)
  } catch {
    return false
  }
}

function ipv4ToInt(ip) {
  const parts = ip.split('.').map(Number)
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null
  return (((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0)
}

function isPrivateOrReservedIpv4(ip) {
  const v = ipv4ToInt(ip)
  if (v === null) return true
  const a = (v >>> 24) & 0xff
  const b = (v >>> 16) & 0xff
  if (a === 0) return true // 0.0.0.0/8 unspecified
  if (a === 10) return true // 10.0.0.0/8 RFC1918
  if (a === 100 && b >= 64 && b <= 127) return true // 100.64.0.0/10 CGNAT
  if (a === 127) return true // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true // 169.254.0.0/16 link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true // 172.16.0.0/12 RFC1918
  if (a === 192 && b === 0 && ((v >>> 8) & 0xff) === 0) return true // 192.0.0.0/24 IETF protocol
  if (a === 192 && b === 0 && ((v >>> 8) & 0xff) === 2) return true // 192.0.2.0/24 TEST-NET-1
  if (a === 192 && b === 168) return true // 192.168.0.0/16 RFC1918
  if (a === 198 && (b === 18 || b === 19)) return true // 198.18.0.0/15 benchmark
  if (a === 198 && b === 51 && ((v >>> 8) & 0xff) === 100) return true // 198.51.100.0/24 TEST-NET-2
  if (a === 203 && b === 0 && ((v >>> 8) & 0xff) === 113) return true // 203.0.113.0/24 TEST-NET-3
  if (a >= 224) return true // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved
  return false
}

function isPrivateOrReservedIp(rawIp) {
  const ip = String(rawIp || '').trim().toLowerCase().replace(/^\[|\]$/g, '')
  if (!ip) return true
  const ver = net.isIP(ip)
  if (ver === 4) return isPrivateOrReservedIpv4(ip)
  if (ver === 6) {
    if (ip === '::' || ip === '::1') return true
    if (ip.startsWith('::ffff:')) {
      const mapped = ip.slice(7)
      if (net.isIP(mapped) === 4) return isPrivateOrReservedIpv4(mapped)
      const hex = mapped.split(':')
      if (hex.length === 2) {
        const hi = parseInt(hex[0], 16)
        const lo = parseInt(hex[1], 16)
        if (!Number.isNaN(hi) && !Number.isNaN(lo)) {
          const v4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`
          return isPrivateOrReservedIpv4(v4)
        }
      }
      return true
    }
    if (ip.startsWith('fe8') || ip.startsWith('fe9') || ip.startsWith('fea') || ip.startsWith('feb')) return true
    if (ip.startsWith('fc') || ip.startsWith('fd')) return true
    if (ip.startsWith('ff')) return true
    if (ip.startsWith('2001:db8:')) return true
    return false
  }
  return true
}

async function validateRemoteFetchUrl(raw, lookupFn = dns.promises.lookup) {
  let parsed
  try {
    parsed = new URL(String(raw || '').trim())
  } catch {
    throw new Error('invalid_url')
  }
  if (!ALLOWED_FETCH_PROTOCOLS.has(parsed.protocol)) {
    throw new Error('blocked_protocol')
  }
  if (parsed.username || parsed.password) {
    throw new Error('blocked_credentials')
  }
  const host = parsed.hostname.toLowerCase().replace(/\.+$/, '')
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new Error('blocked_host')
  }
  const bareHost = host.replace(/^\[|\]$/g, '')
  if (net.isIP(bareHost)) {
    if (isPrivateOrReservedIp(bareHost)) throw new Error('blocked_ip')
    return { parsed, addresses: [{ address: bareHost, family: net.isIP(bareHost) }] }
  }
  const records = await lookupFn(bareHost, { all: true })
  const list = Array.isArray(records) ? records : (records ? [records] : [])
  if (!list.length) throw new Error('dns_empty')
  for (const rec of list) {
    if (!rec?.address || isPrivateOrReservedIp(rec.address)) {
      throw new Error('blocked_ip')
    }
  }
  return { parsed, addresses: list }
}

function sanitizeHeaderValue(value) {
  return String(value ?? '').replace(/[\r\n\0]+/g, ' ').trim()
}

function isValidEmail(value) {
  const s = String(value ?? '').trim()
  if (!s || s.length > 254 || /[\r\n\0\s<>]/.test(s)) return false
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)
}

function buildSafeEml({ to, from, subject, html }) {
  const cleanTo = sanitizeHeaderValue(to)
  if (!isValidEmail(cleanTo)) return null
  const cleanFrom = sanitizeHeaderValue(from)
  const validFrom = cleanFrom && isValidEmail(cleanFrom) ? cleanFrom : ''
  const cleanSubject = sanitizeHeaderValue(subject || 'HELYS')
  const sub = `=?UTF-8?B?${Buffer.from(cleanSubject, 'utf8').toString('base64')}?=`
  const body = String(html || '')
  return `MIME-Version: 1.0\r\n${validFrom ? `From: ${validFrom}\r\n` : ''}To: ${cleanTo}\r\nSubject: ${sub}\r\nContent-Type: text/html; charset=UTF-8\r\nContent-Transfer-Encoding: 8bit\r\n\r\n${body}`
}

function safeTempEmlPath(tempDir, filename) {
  const baseDir = path.resolve(String(tempDir || ''))
  const stripped = String(filename || 'helys')
    .replace(/\.eml$/i, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60) || 'helys'
  const candidate = path.resolve(baseDir, `${stripped}.eml`)
  const prefix = baseDir.endsWith(path.sep) ? baseDir : `${baseDir}${path.sep}`
  if (!candidate.startsWith(prefix)) {
    throw new Error('path_traversal')
  }
  return candidate
}

module.exports = {
  isSafeExternalUrl,
  isPrivateOrReservedIp,
  validateRemoteFetchUrl,
  sanitizeHeaderValue,
  isValidEmail,
  buildSafeEml,
  safeTempEmlPath,
}
