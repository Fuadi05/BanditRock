// ============================================
// utils/security.js
// Helper keamanan terpusat: validasi magic bytes,
// sanitasi URL, Order ID entropi tinggi, & masking PII
// ============================================

const crypto = require('crypto')

// Alfabet alfanumerik bebas ambiguitas (tanpa 0, O, 1, I) -> 32^6 = 1.073.741.824 kombinasi/hari
const ORDER_ID_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'

function generateOrderId(prefix = 'BMA') {
  const now = new Date()
  const dateStr = now.toISOString().slice(0, 10).replace(/-/g, '')
  let suffix = ''
  for (let i = 0; i < 6; i++) {
    suffix += ORDER_ID_ALPHABET[crypto.randomInt(0, ORDER_ID_ALPHABET.length)]
  }
  return `${prefix}-${dateStr}-${suffix}`
}

function asTrimmedString(val, maxLen = 500) {
  if (typeof val !== 'string') return null
  return val.trim().slice(0, maxLen)
}

function isValidOrderId(id) {
  if (typeof id !== 'string') return false
  return /^BMA-(K-)?\d{8}-[A-Z0-9]{3,10}$/i.test(id.trim())
}

function isValidPhone(phone) {
  if (typeof phone !== 'string') return false
  const clean = phone.trim()
  if (clean.length < 8 || clean.length > 25) return false
  return /^[0-9+\-\s()]+$/.test(clean) && clean.replace(/\D/g, '').length >= 8
}

function normalizePhoneDigits(phone) {
  if (typeof phone !== 'string') return ''
  let digits = phone.replace(/\D/g, '')
  if (digits.startsWith('0')) {
    digits = '62' + digits.slice(1)
  }
  return digits
}

function phonesMatch(inputPhone, storedPhone) {
  const a = normalizePhoneDigits(inputPhone)
  const b = normalizePhoneDigits(storedPhone)
  if (a.length < 8 || b.length < 8 || a.length !== b.length) return false
  return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'))
}

function isValidIsoDate(val) {
  if (typeof val !== 'string') return false
  const trimmed = val.trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return false
  const [y, m, d] = trimmed.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
}

function isValidYearMonth(val) {
  if (typeof val !== 'string') return false
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(val.trim())
}

/**
 * Validasi magic bytes (signature biner asli) pada file upload
 * agar attacker tidak dapat memalsukan Content-Type header (mis. HTML/SVG disamarkan sebagai PNG/PDF).
 */
function validateFileMagicBytes(buffer, declaredMime, allowPdf = false) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) {
    return { valid: false, reason: 'File kosong atau rusak.' }
  }

  const normalizedDeclared = typeof declaredMime === 'string'
    ? declaredMime.trim().toLowerCase()
    : ''

  // JPEG: FF D8 FF
  const isJpeg = buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff
  if (isJpeg) {
    if (normalizedDeclared && !['image/jpeg', 'image/jpg'].includes(normalizedDeclared)) {
      return { valid: false, reason: 'Tipe MIME file tidak sesuai dengan isi gambar JPEG.' }
    }
    return { valid: true, mime: 'image/jpeg', ext: 'jpg' }
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  const isPng =
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  if (isPng) {
    if (normalizedDeclared && normalizedDeclared !== 'image/png') {
      return { valid: false, reason: 'Tipe MIME file tidak sesuai dengan isi gambar PNG.' }
    }
    return { valid: true, mime: 'image/png', ext: 'png' }
  }

  // WEBP: "RIFF" .... "WEBP"
  const isWebp =
    buffer.slice(0, 4).toString('ascii') === 'RIFF' &&
    buffer.slice(8, 12).toString('ascii') === 'WEBP'
  if (isWebp) {
    if (normalizedDeclared && normalizedDeclared !== 'image/webp') {
      return { valid: false, reason: 'Tipe MIME file tidak sesuai dengan isi gambar WEBP.' }
    }
    return { valid: true, mime: 'image/webp', ext: 'webp' }
  }

  // PDF: "%PDF-" (hanya jika diizinkan, mis. bukti transfer)
  if (allowPdf) {
    const isPdf = buffer.slice(0, 5).toString('ascii') === '%PDF-'
    if (isPdf) {
      if (normalizedDeclared && normalizedDeclared !== 'application/pdf') {
        return { valid: false, reason: 'Tipe MIME file tidak sesuai dengan dokumen PDF.' }
      }
      return { valid: true, mime: 'application/pdf', ext: 'pdf' }
    }
  }

  return {
    valid: false,
    reason: allowPdf
      ? 'Isi file tidak cocok dengan format gambar (JPG, PNG, WEBP) atau PDF yang valid.'
      : 'Isi file tidak cocok dengan format gambar (JPG, PNG, WEBP) yang valid.'
  }
}

/**
 * Validasi URL untuk mencegah skema berbahaya seperti javascript:, data:, vbscript:
 */
function sanitizeHttpUrl(rawUrl, allowRelative = false) {
  if (rawUrl === null || rawUrl === undefined) return ''
  if (typeof rawUrl !== 'string') return null
  const str = rawUrl.trim()
  if (!str) return ''
  if (str.length > 500 || /[\u0000-\u001F\u007F"'<>]/.test(str)) {
    return null
  }

  if (allowRelative && /^images\/[a-zA-Z0-9._\-\/ ]+$/.test(str) && !str.includes('..')) {
    return str
  }

  try {
    const parsed = new URL(str)
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString()
    }
  } catch (_) {
    return null
  }
  return null
}

function maskPhone(phone) {
  const str = String(phone || '').trim()
  if (str.length <= 6) return '***'
  return str.slice(0, 4) + '****' + str.slice(-3)
}

function maskName(name) {
  const str = String(name || '').trim()
  if (!str) return '-'
  return str
    .split(/\s+/)
    .map(part => {
      if (part.length <= 1) return '*'
      if (part.length <= 3) return part[0] + '*'.repeat(part.length - 1)
      return part.slice(0, 2) + '*'.repeat(Math.min(part.length - 2, 5))
    })
    .join(' ')
}

function maskStreetAddress(address) {
  const str = String(address || '').trim()
  if (!str) return null
  if (str.length <= 6) return '***'
  return str.slice(0, 4) + '****'
}

module.exports = {
  generateOrderId,
  asTrimmedString,
  isValidOrderId,
  isValidPhone,
  normalizePhoneDigits,
  phonesMatch,
  isValidIsoDate,
  isValidYearMonth,
  validateFileMagicBytes,
  sanitizeHttpUrl,
  maskPhone,
  maskName,
  maskStreetAddress
}
