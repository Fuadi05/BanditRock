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

// Import rate limiters (limiter spesifik per-route dipasang langsung di dalam router-nya)
const { apiLimiter } = require('./middleware/rateLimiter')

// Inisialisasi Express
const app = express()
const PORT = process.env.PORT || 3000
const IS_PASSENGER = Boolean(
  process.env.PASSENGER_BASE_URI ||
  process.env.PASSENGER_APP_ENV ||
  process.env.IN_PASSENGER ||
  process.env.LSNODE_ROOT ||
  process.env.LSNODE_SOCKET ||
  process.env.LSNODE_STARTUP_FILE ||
  process.env.CL_APP_ROOT
)
// Fail-closed: mode produksi aktif secara default; development hanya aktif jika eksplisit & bukan di lingkungan Passenger/LiteSpeed
const IS_DEVELOPMENT = !IS_PASSENGER && String(process.env.NODE_ENV || '').trim().toLowerCase() === 'development'

// Nonaktifkan extended qs query parser (hanya gunakan parser flat sederhana)
// Mencegah injeksi objek query seperti ?kategori[toString]=1
app.set('query parser', 'simple')

// Konfigurasi trust proxy secara kondisional agar X-Forwarded-For tidak dapat di-spoof
// saat server diakses langsung tanpa reverse proxy.
function resolveTrustProxy() {
  if (process.env.TRUST_PROXY !== undefined && String(process.env.TRUST_PROXY).trim() !== '') {
    const raw = String(process.env.TRUST_PROXY).trim().toLowerCase()
    if (raw === 'false' || raw === '0') return false
    if (raw === 'true') return 1
    const hops = Number(raw)
    if (Number.isInteger(hops) && hops >= 0) return hops
    return false
  }
  return IS_PASSENGER ? 1 : false
}

app.set('trust proxy', resolveTrustProxy())
app.disable('x-powered-by')

function isRequestHttps(req) {
  if (req.secure) return true
  if (!app.get('trust proxy')) return false
  const proto = String(req.get('x-forwarded-proto') || '').split(',')[0].trim().toLowerCase()
  const ssl = String(req.get('x-forwarded-ssl') || req.get('front-end-https') || '').trim().toLowerCase()
  return proto === 'https' || ssl === 'on'
}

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
  if (isRequestHttps(req)) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains')
  }
  next()
})

// Tolak URL dengan slash berulang (//) sebelum middleware/router apa pun
// Mencegah bypass path-scoped middleware atau perbedaan parsing antar router
app.use((req, res, next) => {
  const rawPath = (req.url || '/').split('?')[0]
  if (rawPath.includes('//')) {
    return res.status(400).json({
      success: false,
      message: 'Format URL tidak valid.'
    })
  }
  next()
})

// Penegakan HTTPS di mode produksi (kecuali dinonaktifkan eksplisit via ALLOW_INSECURE_HTTP=true)
app.use((req, res, next) => {
  if (IS_DEVELOPMENT || process.env.ALLOW_INSECURE_HTTP === 'true') return next()
  if (isRequestHttps(req)) return next()
  return res.status(426).json({
    success: false,
    message: 'Koneksi API wajib menggunakan HTTPS.'
  })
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

// Parse body request format JSON & URL-encoded (batas ketat 256 KB; upload file pakai multer)
app.use(express.json({ limit: '256kb' }))
app.use(express.urlencoded({ extended: false, limit: '256kb' }))


// ═══════════════════════════════════════
// RATE LIMITER GLOBAL (/api)
// Limiter per-route & header Cache-Control: no-store dipasang langsung di masing-masing router
// ═══════════════════════════════════════

app.use('/api', apiLimiter)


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
    version: '1.2.1'
  })
})


// ═══════════════════════════════════════
// GLOBAL ERROR HANDLER
// ═══════════════════════════════════════

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error('❌ Unhandled Error:', err.message)

  if (err.code === 'LIMIT_FILE_SIZE' || err.code === 'LIMIT_FIELD_VALUE') {
    return res.status(413).json({
      success: false,
      message: '📁 Ukuran file atau input terlalu besar. Maksimal file 5 MB.'
    })
  }

  if (
    err.name === 'MulterError' ||
    ['LIMIT_PART_COUNT', 'LIMIT_FIELD_COUNT', 'LIMIT_FIELD_KEY', 'LIMIT_FILE_COUNT', 'LIMIT_UNEXPECTED_FILE'].includes(err.code)
  ) {
    return res.status(400).json({
      success: false,
      message: 'Format atau jumlah field upload multipart tidak valid.'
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

const LISTEN_HOST = process.env.HOST || (IS_PASSENGER ? undefined : '127.0.0.1')

if (process.env.BANDITROCK_TEST_MODE !== '1') {
  const onListen = () => {
    console.log('')
    console.log('🪨 ════════════════════════════════════════')
    console.log('   BATU MERAPI API SERVER')
    console.log(`   🟢 Berjalan di: http://${LISTEN_HOST || 'localhost'}:${PORT}`)
    console.log('🪨 ════════════════════════════════════════')
    console.log('')
  }
  if (LISTEN_HOST) {
    app.listen(PORT, LISTEN_HOST, onListen)
  } else {
    app.listen(PORT, onListen)
  }
}

module.exports = app
