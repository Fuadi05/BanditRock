// ============================================
// index.js — Server Utama Express.js
// Sistem Informasi Penjualan Batu Alam Merapi
// ============================================
// Menggabungkan seluruh routes, middleware, dan konfigurasi.
// Jalankan: npm run dev (development) atau npm start (production)

// override: true memastikan NODE_ENV=production di .env tidak tertimpa default 'development' dari cPanel Passenger
require('dotenv').config({ override: true })

// Fail-fast jika JWT_SECRET belum dikonfigurasi dengan benar
if (!process.env.JWT_SECRET || String(process.env.JWT_SECRET).trim().length < 16) {
  console.error('❌ FATAL: JWT_SECRET harus diatur di file .env dengan panjang minimal 16 karakter.')
  process.exit(1)
}
if (String(process.env.JWT_SECRET).trim().length < 32) {
  console.warn('⚠️ PERINGATAN KEAMANAN: JWT_SECRET disarankan minimal 32 karakter acak kriptografis.')
}

const express = require('express')
const cors = require('cors')

// Import routes
const userRoutes = require('./routes/user-routes')
const adminRoutes = require('./routes/admin-routes')

// Import rate limiters
const {
  apiLimiter,
  checkoutLimiter,
  paymentLimiter,
  loginLimiter,
  trackSearchLimiter,
  adminActionLimiter
} = require('./middleware/rateLimiter')

// Inisialisasi Express
const app = express()
const PORT = process.env.PORT || 3000
// Fail-closed: mode produksi aktif secara default; development hanya aktif jika eksplisit & bukan di lingkungan Passenger
const IS_DEVELOPMENT = !process.env.PASSENGER_BASE_URI && String(process.env.NODE_ENV || '').trim().toLowerCase() === 'development'

// Trust tepat 1 hop reverse proxy (cPanel Apache/LiteSpeed Passenger)
// agar deteksi IP pada express-rate-limit akurat dan tidak bisa di-spoof via X-Forwarded-For
app.set('trust proxy', 1)
app.disable('x-powered-by')

// ═══════════════════════════════════════
// MIDDLEWARE GLOBAL & SECURITY HEADERS
// ═══════════════════════════════════════

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('X-Frame-Options', 'SAMEORIGIN')
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin')
  res.setHeader('Cross-Origin-Resource-Policy', 'same-site')
  res.setHeader('Permissions-Policy', 'camera=(), geolocation=(), microphone=()')
  res.setHeader('Vary', 'Origin, Sec-Fetch-Dest, Sec-Fetch-Mode, Sec-Fetch-Site')
  next()
})

// Fetch Metadata Resource Isolation (tolak request cross-site berbahaya sebelum autentikasi)
app.use((req, res, next) => {
  if (IS_DEVELOPMENT) return next()

  const site = req.get('Sec-Fetch-Site')
  const mode = req.get('Sec-Fetch-Mode')
  const dest = req.get('Sec-Fetch-Dest')

  // Fallback untuk client non-browser (curl, health check) atau browser lama
  if (!site) return next()

  // Izinkan same-origin (batumerapi.biz.id), same-site (admin.batumerapi.biz.id), dan navigasi langsung (none)
  if (['same-origin', 'same-site', 'none'].includes(site)) return next()

  // Izinkan navigasi GET standar (misal link ke health check)
  if (site === 'cross-site' && mode === 'navigate' && req.method === 'GET' && !['object', 'embed'].includes(dest)) {
    return next()
  }

  return res.status(403).json({
    success: false,
    message: 'Permintaan lintas situs ditolak oleh kebijakan isolasi sumber daya.'
  })
})

// Konfigurasi CORS hanya untuk domain resmi Batu Merapi (localhost hanya di mode development)
const allowedOrigins = [
  'https://batumerapi.biz.id',
  'https://www.batumerapi.biz.id',
  'https://admin.batumerapi.biz.id',
  ...(IS_DEVELOPMENT ? ['http://localhost:3000', 'http://localhost:5500', 'http://127.0.0.1:5500'] : [])
]

app.use(cors({
  origin: (origin, callback) => {
    // Izinkan request tanpa origin (same-origin, server-to-server) atau origin yang terdaftar
    if (!origin || allowedOrigins.includes(origin)) {
      return callback(null, true)
    }
    return callback(new Error('Origin tidak diizinkan oleh kebijakan CORS.'))
  },
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization']
}))

// Jangan cache respons sensitif (admin & tracking order) di browser maupun proxy
app.use(['/api/admin', '/api/order', '/api/pembayaran'], (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, max-age=0')
  res.setHeader('Pragma', 'no-cache')
  next()
})

// Parse body request format JSON & URL-encoded (batas ketat 256 KB; upload file pakai multer)
app.use(express.json({ limit: '256kb' }))
app.use(express.urlencoded({ extended: true, limit: '256kb' }))


// ═══════════════════════════════════════
// RATE LIMITER (global + per-route sensitif)
// ═══════════════════════════════════════

app.use('/api', apiLimiter)

// Batasi khusus PEMBUATAN pesanan baru (POST)
app.post('/api/order', checkoutLimiter)

// Batasi endpoint upload bukti bayar
app.post('/api/pembayaran', paymentLimiter)

// Batasi percobaan login admin (anti brute-force)
app.post('/api/admin/login', loginLimiter)

// Batasi upload & pembaruan profil admin
app.post('/api/admin/upload', adminActionLimiter)
app.put('/api/admin/profile', adminActionLimiter)

// Batasi pelacakan pesanan (anti enumerasi Order ID)
app.use('/api/order/track', trackSearchLimiter)


// ═══════════════════════════════════════
// MOUNT ROUTES
// ═══════════════════════════════════════

// Routes publik (customer / pembeli)
app.use('/api', userRoutes)

// Routes admin (dilindungi JWT + token_version di dalam file route-nya)
app.use('/api/admin', adminRoutes)


// ═══════════════════════════════════════
// ROUTE INFO / HEALTH CHECK
// ═══════════════════════════════════════

app.get('/', (req, res) => {
  res.json({
    success: true,
    message: '🪨 Batu Merapi API — Server berjalan!',
    version: '1.2.0'
  })
})


// ═══════════════════════════════════════
// GLOBAL ERROR HANDLER
// ═══════════════════════════════════════

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error('❌ Unhandled Error:', err.message)

  if (err.code === 'LIMIT_FILE_SIZE') {
    return res.status(413).json({
      success: false,
      message: '📁 Ukuran file terlalu besar. Maksimal 5 MB.'
    })
  }

  if (err.message && err.message.includes('Format file')) {
    return res.status(400).json({
      success: false,
      message: err.message
    })
  }

  if (err.message && err.message.includes('CORS')) {
    return res.status(403).json({
      success: false,
      message: err.message
    })
  }

  if (err.type === 'entity.too.large') {
    return res.status(413).json({
      success: false,
      message: 'Ukuran payload request terlalu besar.'
    })
  }

  res.status(500).json({
    success: false,
    message: 'Terjadi kesalahan internal pada server.'
  })
})


// ═══════════════════════════════════════
// JALANKAN SERVER
// ═══════════════════════════════════════

app.listen(PORT, () => {
  console.log('')
  console.log('🪨 ════════════════════════════════════════')
  console.log('   BATU MERAPI API SERVER')
  console.log(`   🟢 Berjalan di: http://localhost:${PORT}`)
  console.log('🪨 ════════════════════════════════════════')
  console.log('')
})
