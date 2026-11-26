// ============================================
// middleware/rateLimiter.js
// Pembatas request untuk mencegah spam, abuse & brute-force
// ============================================

const rateLimit = require('express-rate-limit')

// Limiter global untuk seluruh endpoint /api
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 250,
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
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: '⚠️ Terlalu banyak permintaan pelacakan pesanan. Silakan tunggu beberapa saat.'
  }
})

// Limiter untuk aksi sensitif admin (upload file, ubah profil/password)
const adminActionLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: '⚠️ Terlalu banyak permintaan admin dari IP ini. Silakan tunggu beberapa saat.'
  }
})

module.exports = {
  apiLimiter,
  checkoutLimiter,
  paymentLimiter,
  loginLimiter,
  trackSearchLimiter,
  adminActionLimiter
}
