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

function isValidOrderId(id) {
  return /^BMA-(K-)?\d{8}-[A-Z0-9]{3,10}$/i.test(String(id || '').trim())
}

function isValidPhone(phone) {
  const clean = String(phone || '').trim()
  if (clean.length < 8 || clean.length > 25) return false
  return /^[0-9+\-\s()]+$/.test(clean) && clean.replace(/\D/g, '').length >= 8
}

function isValidIsoDate(val) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(val || '').trim())) return false
  const [y, m, d] = String(val).trim().split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
}

function isValidYearMonth(val) {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(String(val || '').trim())
}

/**
 * Validasi magic bytes (signature biner asli) pada file upload
 * agar attacker tidak dapat memalsukan Content-Type header (mis. HTML/SVG disamarkan sebagai PNG/PDF).
 */
function validateFileMagicBytes(buffer, declaredMime, allowPdf = false) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) {
    return { valid: false, reason: 'File kosong atau rusak.' }
  }

  // JPEG: FF D8 FF
  const isJpeg = buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff
  if (isJpeg) {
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
    return { valid: true, mime: 'image/png', ext: 'png' }
  }

  // WEBP: "RIFF" .... "WEBP"
  const isWebp =
    buffer.slice(0, 4).toString('ascii') === 'RIFF' &&
    buffer.slice(8, 12).toString('ascii') === 'WEBP'
  if (isWebp) {
    return { valid: true, mime: 'image/webp', ext: 'webp' }
  }

  // PDF: "%PDF-" (hanya jika diizinkan, mis. bukti transfer)
  if (allowPdf) {
    const isPdf = buffer.slice(0, 5).toString('ascii') === '%PDF-'
    if (isPdf) {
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
  const str = String(rawUrl).trim()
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
  isValidOrderId,
  isValidPhone,
  isValidIsoDate,
  isValidYearMonth,
  validateFileMagicBytes,
  sanitizeHttpUrl,
  maskPhone,
  maskName,
  maskStreetAddress
}
