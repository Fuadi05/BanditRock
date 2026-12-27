// ============================================
// middleware/rateLimiter.js
// Pembatas request untuk mencegah spam, abuse & brute-force
// Dilengkapi normalisasi subnet IPv6 (/64) & per-account lockout
// ============================================

const net = require('net')
const rateLimit = require('express-rate-limit')

/**
 * Normalisasi alamat IP klien untuk key rate-limiter:
 * - Memetakan IPv4-mapped IPv6 (::ffff:1.2.3.4) menjadi IPv4 murni
 * - Memotong alamat IPv6 ke prefiks /64 agar rotasi alamat dalam satu subnet /64
 *   tetap dihitung dalam satu bucket rate-limit yang sama.
 */
function normalizeClientIp(rawIp) {
  let addr = typeof rawIp === 'string' ? rawIp.trim() : ''
  if (!addr) return 'unknown'

  // Hapus zone index IPv6 jika ada (mis. fe80::1%eth0)
  const zoneIdx = addr.indexOf('%')
  if (zoneIdx !== -1) addr = addr.slice(0, zoneIdx)

  // Normalisasi IPv4-mapped IPv6 (::ffff:192.0.2.1)
  if (/^::ffff:/i.test(addr)) {
    const mapped = addr.slice(7)
    if (net.isIPv4(mapped)) return mapped
  }

  if (net.isIPv4(addr)) {
    return addr
  }

  if (net.isIPv6(addr)) {
    // Jika berakhir dengan IPv4 embedded (mis. ::192.0.2.1) konversi 2 hextet terakhir
    let ipv6 = addr.toLowerCase()
    const lastColon = ipv6.lastIndexOf(':')
    const tail = ipv6.slice(lastColon + 1)
    if (tail.includes('.') && net.isIPv4(tail)) {
      const octets = tail.split('.').map(Number)
      const h1 = ((octets[0] << 8) | octets[1]).toString(16)
      const h2 = ((octets[2] << 8) | octets[3]).toString(16)
      ipv6 = `${ipv6.slice(0, lastColon)}:${h1}:${h2}`
    }

    const halves = ipv6.split('::')
    let groups
    if (halves.length === 2) {
      const left = halves[0] ? halves[0].split(':') : []
      const right = halves[1] ? halves[1].split(':') : []
      const missing = Math.max(0, 8 - (left.length + right.length))
      groups = [...left, ...Array(missing).fill('0'), ...right]
    } else {
      groups = ipv6.split(':')
    }

    if (groups.length === 8) {
      const prefix64 = groups.slice(0, 4).map(g => g.padStart(4, '0')).join(':')
      return `${prefix64}::/64`
    }
    return ipv6
  }

  return addr
}

function normalizeClientIpKey(req) {
  return normalizeClientIp(req.ip || (req.socket && req.socket.remoteAddress) || '')
}

function adminAccountKey(req) {
  const ipKey = normalizeClientIpKey(req)
  const adminId = req.admin && req.admin.id ? String(req.admin.id) : 'anon'
  return `admin:${adminId}:${ipKey}`
}

// ── Per-account / per-username failed-attempt lockout (bounded in-memory map) ──
const ACCOUNT_LOCKOUT_MAX_ENTRIES = 5000
const ACCOUNT_LOCKOUT_WINDOW_MS = 15 * 60 * 1000
const ACCOUNT_LOCKOUT_DURATION_MS = 15 * 60 * 1000
const ACCOUNT_LOCKOUT_MAX_ATTEMPTS = 8
const accountFailureStore = new Map()

function pruneAccountStore(now) {
  if (accountFailureStore.size <= ACCOUNT_LOCKOUT_MAX_ENTRIES) return
  for (const [k, entry] of accountFailureStore.entries()) {
    if (entry.lockedUntil <= now && (now - entry.windowStart) > ACCOUNT_LOCKOUT_WINDOW_MS) {
      accountFailureStore.delete(k)
    }
    if (accountFailureStore.size <= ACCOUNT_LOCKOUT_MAX_ENTRIES * 0.8) break
  }
  if (accountFailureStore.size > ACCOUNT_LOCKOUT_MAX_ENTRIES) {
    const oldestKey = accountFailureStore.keys().next().value
    if (oldestKey !== undefined) accountFailureStore.delete(oldestKey)
  }
}

function checkAccountLockout(key) {
  const now = Date.now()
  const entry = accountFailureStore.get(key)
  if (!entry) return { locked: false, retryAfterSec: 0 }
  if (entry.lockedUntil > now) {
    return {
      locked: true,
      retryAfterSec: Math.ceil((entry.lockedUntil - now) / 1000)
    }
  }
  if ((now - entry.windowStart) > ACCOUNT_LOCKOUT_WINDOW_MS) {
    accountFailureStore.delete(key)
  }
  return { locked: false, retryAfterSec: 0 }
}

function recordAccountFailure(key) {
  const now = Date.now()
  pruneAccountStore(now)
  let entry = accountFailureStore.get(key)
  if (!entry || (now - entry.windowStart) > ACCOUNT_LOCKOUT_WINDOW_MS) {
    entry = { count: 0, windowStart: now, lockedUntil: 0 }
  }
  entry.count += 1
  if (entry.count >= ACCOUNT_LOCKOUT_MAX_ATTEMPTS) {
    entry.lockedUntil = now + ACCOUNT_LOCKOUT_DURATION_MS
  }
  accountFailureStore.set(key, entry)
  return entry
}

function clearAccountFailures(key) {
  accountFailureStore.delete(key)
}

// Limiter global untuk seluruh endpoint /api
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 250,
  keyGenerator: normalizeClientIpKey,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: '⚠️ Terlalu banyak permintaan dari IP ini. Coba lagi dalam beberapa menit.'
  }
})

// Limiter untuk endpoint checkout (pembuatan pesanan)
const checkoutLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  keyGenerator: normalizeClientIpKey,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: '⚠️ Terlalu banyak permintaan checkout dari IP ini. Coba lagi dalam 15 menit.'
  }
})

// Limiter untuk endpoint upload bukti pembayaran
const paymentLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  keyGenerator: normalizeClientIpKey,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: '⚠️ Terlalu banyak upload bukti bayar dari IP ini. Coba lagi dalam 15 menit.'
  }
})

// Limiter ketat untuk login admin (mencegah brute-force password)
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 8,
  keyGenerator: normalizeClientIpKey,
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: '⛔ Terlalu banyak percobaan login gagal. Silakan tunggu 15 menit.'
  }
})

// Limiter untuk pelacakan pesanan (mencegah enumerasi Order ID)
const trackSearchLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 40,
  keyGenerator: normalizeClientIpKey,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: '⚠️ Terlalu banyak permintaan pelacakan pesanan. Silakan tunggu beberapa saat.'
  }
})

// Limiter untuk aksi sensitif admin (kompatibilitas & upload gambar, dipasang setelah verifyToken)
const adminActionLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  keyGenerator: adminAccountKey,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: '⚠️ Terlalu banyak permintaan admin. Silakan tunggu beberapa saat.'
  }
})

// Limiter ketat khusus perubahan profil / verifikasi current_password admin (dipasang setelah verifyToken)
const adminProfileLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 12,
  keyGenerator: adminAccountKey,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: '⛔ Terlalu banyak percobaan pembaruan profil admin. Silakan tunggu 15 menit.'
  }
})

module.exports = {
  normalizeClientIp,
  normalizeClientIpKey,
  checkAccountLockout,
  recordAccountFailure,
  clearAccountFailures,
  apiLimiter,
  checkoutLimiter,
  paymentLimiter,
  loginLimiter,
  trackSearchLimiter,
  adminActionLimiter,
  adminProfileLimiter
}
