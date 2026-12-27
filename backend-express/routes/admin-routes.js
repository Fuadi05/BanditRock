// ============================================
// routes/admin-routes.js
// Endpoint khusus admin (dilindungi JWT + token_version)
// ============================================

const crypto = require('crypto')
const express = require('express')
const bcrypt = require('bcryptjs')
const jwt = require('jsonwebtoken')
const multer = require('multer')
const supabase = require('../config/supabase')
const verifyToken = require('../middleware/auth')
const {
  generateOrderId,
  asTrimmedString,
  isValidPhone,
  isValidIsoDate,
  isValidYearMonth,
  validateFileMagicBytes,
  sanitizeHttpUrl
} = require('../utils/security')
const {
  loginLimiter,
  adminActionLimiter,
  adminProfileLimiter,
  checkAccountLockout,
  recordAccountFailure,
  clearAccountFailures
} = require('../middleware/rateLimiter')
const {
  PRODUCTS_BUCKET,
  chunkArray,
  signPaymentProofs,
  invalidateProductCache
} = require('../utils/storage')

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 5 * 1024 * 1024,
    files: 1,
    fields: 0,
    fieldSize: 0,
    fieldNameSize: 100,
    parts: 1,
    fieldNestingDepth: 0,
    fieldArrayIndexLimit: 0
  },
  fileFilter: (req, file, cb) => {
    const allowedTypes = ['image/jpeg', 'image/png', 'image/jpg', 'image/webp']
    if (allowedTypes.includes(file.mimetype)) cb(null, true)
    else cb(new Error('Format file tidak didukung. Hanya JPG, PNG, dan WEBP yang diperbolehkan.'))
  }
})

const router = express.Router()

// Jangan cache respons sensitif admin di browser maupun proxy
router.use((req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, max-age=0')
  res.setHeader('Pragma', 'no-cache')
  next()
})

const ALLOWED_ORDER_STATUSES = [
  'pending',
  'pending_payment',
  'waiting_verification',
  'paid',
  'processing',
  'shipped',
  'completed',
  'cancelled'
]

const ADMIN_LIST_DEFAULT_LIMIT = 200
const ADMIN_LIST_MAX_LIMIT = 500
const SUPABASE_IN_CHUNK_SIZE = 100

function parseListPagination(query) {
  const rawLimit = typeof query.limit === 'string' ? Number(query.limit) : NaN
  const rawPage = typeof query.page === 'string' ? Number(query.page) : NaN
  const limit = Number.isInteger(rawLimit) && rawLimit >= 1
    ? Math.min(rawLimit, ADMIN_LIST_MAX_LIMIT)
    : ADMIN_LIST_DEFAULT_LIMIT
  const page = Number.isInteger(rawPage) && rawPage >= 1 ? rawPage : 1
  const from = (page - 1) * limit
  const to = from + limit - 1
  return { page, limit, from, to }
}

async function fetchInChunks(table, selectCols, filterCol, ids, orderOpts) {
  const uniqueIds = [...new Set((ids || []).filter(Boolean))]
  if (uniqueIds.length === 0) return []
  const chunks = chunkArray(uniqueIds, SUPABASE_IN_CHUNK_SIZE)
  const results = []
  for (const chunk of chunks) {
    let q = supabase.from(table).select(selectCols).in(filterCol, chunk)
    if (orderOpts && orderOpts.column) {
      q = q.order(orderOpts.column, { ascending: Boolean(orderOpts.ascending) })
    }
    const { data, error } = await q
    if (error) throw error
    if (Array.isArray(data)) results.push(...data)
  }
  return results
}

// Hash bcrypt dummy valid COST 12 (setara dengan bcrypt.hash(..., 12) di PUT /profile)
// untuk mitigasi timing attack saat username tidak ditemukan atau dinonaktifkan
const DUMMY_BCRYPT_HASH = '$2a$12$gOtKB06nHQqnr7xTKx7bRet0XhafABmpg45QNFVF81HERGBaY/r5i'

function signAdminToken(admin) {
  return jwt.sign(
    {
      id: admin.id,
      username: admin.username,
      tv: admin.token_version || 1
    },
    process.env.JWT_SECRET,
    {
      expiresIn: '24h',
      algorithm: 'HS256'
    }
  )
}


// ─────────────────────────────────────────────
// POST /api/admin/login
// Verifikasi kredensial admin -> return token JWT (berlaku 24 jam)
// Dilindungi oleh loginLimiter (per-IP /64) & per-username lockout
// ─────────────────────────────────────────────
router.post('/login', loginLimiter, async (req, res) => {
  try {
    const { username, password } = req.body || {}

    if (typeof username !== 'string' || typeof password !== 'string' || !username.trim() || !password) {
      return res.status(400).json({
        success: false,
        message: 'Username dan password wajib diisi.'
      })
    }

    const cleanUsername = username.trim()
    const rawPassword = password

    if (cleanUsername.length > 100 || Buffer.byteLength(rawPassword, 'utf8') > 72) {
      await bcrypt.compare('dummy', DUMMY_BCRYPT_HASH)
      return res.status(401).json({
        success: false,
        message: '⛔ Username atau password salah.'
      })
    }

    const lockoutKey = `login:${cleanUsername.toLowerCase()}`
    const lockState = checkAccountLockout(lockoutKey)
    if (lockState.locked) {
      return res.status(429).json({
        success: false,
        message: '⛔ Terlalu banyak percobaan login gagal untuk akun ini. Silakan coba lagi nanti.'
      })
    }

    // Jalankan query DB secara seragam sebelum menolak akun disabled agar latensi konsisten
    const { data: admin, error } = await supabase
      .from('admins')
      .select('id, username, password_hash, token_version')
      .eq('username', cleanUsername)
      .single()

    const isDisabled = cleanUsername.startsWith('admin_disabled_')
    if (isDisabled || error || !admin) {
      await bcrypt.compare(rawPassword, DUMMY_BCRYPT_HASH)
      recordAccountFailure(lockoutKey)
      return res.status(401).json({
        success: false,
        message: '⛔ Username atau password salah.'
      })
    }

    const isMatch = await bcrypt.compare(rawPassword, admin.password_hash)

    if (!isMatch) {
      recordAccountFailure(lockoutKey)
      return res.status(401).json({
        success: false,
        message: '⛔ Username atau password salah.'
      })
    }

    clearAccountFailures(lockoutKey)
    const token = signAdminToken(admin)

    res.json({
      success: true,
      message: '✅ Login berhasil!',
      data: {
        token,
        admin: {
          id: admin.id,
          username: admin.username
        }
      }
    })
  } catch (err) {
    console.error('Admin login error:', err.message)
    res.status(500).json({
      success: false,
      message: 'Gagal memproses login.'
    })
  }
})


// ═════════════════════════════════════════════
// Semua endpoint di bawah ini MEMERLUKAN TOKEN
// ═════════════════════════════════════════════
router.use(verifyToken)


// ─────────────────────────────────────────────
// POST /api/admin/logout
// Mencabut sesi JWT aktif di sisi server dengan CAS pada token_version
// ─────────────────────────────────────────────
router.post('/logout', async (req, res) => {
  try {
    const currentVersion = req.admin.token_version || 1
    const nextVersion = currentVersion + 1
    const { data: updatedRows, error } = await supabase
      .from('admins')
      .update({ token_version: nextVersion })
      .eq('id', req.admin.id)
      .eq('token_version', currentVersion)
      .select('id')

    if (error) throw error
    if (!Array.isArray(updatedRows) || updatedRows.length === 0) {
      return res.status(401).json({
        success: false,
        message: '⛔ Sesi sudah dicabut atau berubah.'
      })
    }

    res.json({
      success: true,
      message: '✅ Logout berhasil. Sesi Anda telah dicabut.'
    })
  } catch (err) {
    console.error('Admin logout error:', err.message)
    res.status(500).json({
      success: false,
      message: 'Gagal memproses logout.'
    })
  }
})


// ─────────────────────────────────────────────
// POST /api/admin/upload
// Endpoint untuk mengunggah gambar produk / avatar (validasi magic bytes)
// ─────────────────────────────────────────────
router.post('/upload', adminActionLimiter, upload.single('image'), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ success: false, message: 'Tidak ada file yang diunggah.' })
  }

  try {
    const verifiedFile = validateFileMagicBytes(req.file.buffer, req.file.mimetype, false)
    if (!verifiedFile.valid) {
      return res.status(400).json({ success: false, message: verifiedFile.reason })
    }

    const randomHex = crypto.randomBytes(6).toString('hex')
    const fileName = `product_${Date.now()}_${randomHex}.${verifiedFile.ext}`
    const filePath = `products/${fileName}`

    const { error: uploadError } = await supabase
      .storage
      .from(PRODUCTS_BUCKET)
      .upload(filePath, req.file.buffer, {
        contentType: verifiedFile.mime,
        cacheControl: '2592000',
        upsert: false
      })

    if (uploadError) throw uploadError

    const { data: publicUrlData } = supabase
      .storage
      .from(PRODUCTS_BUCKET)
      .getPublicUrl(filePath)

    res.json({ success: true, url: publicUrlData.publicUrl })
  } catch (err) {
    console.error('Upload error:', err.message)
    res.status(500).json({ success: false, message: 'Gagal mengunggah gambar.' })
  }
})


// ─────────────────────────────────────────────
// GET /api/admin/produk
// Mengambil semua produk untuk admin (termasuk nonaktif & harga_max/HPP)
// ─────────────────────────────────────────────
router.get('/produk', async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('products')
      .select('*')
      .order('created_at', { ascending: false })

    if (error) throw error

    res.json({
      success: true,
      data
    })
  } catch (err) {
    console.error('Error GET /api/admin/produk:', err.message)
    res.status(500).json({
      success: false,
      message: 'Gagal memuat produk.'
    })
  }
})


// ─────────────────────────────────────────────
// GET /api/admin/produk/:id
// Mengambil detail lengkap 1 produk untuk form edit admin (termasuk harga_max / HPP)
// ─────────────────────────────────────────────
router.get('/produk/:id', async (req, res) => {
  try {
    const { id } = req.params
    const { data, error } = await supabase
      .from('products')
      .select('*')
      .eq('id', id)
      .single()

    if (error || !data) {
      return res.status(404).json({
        success: false,
        message: 'Produk tidak ditemukan.'
      })
    }

    res.json({
      success: true,
      data
    })
  } catch (err) {
    console.error('Error GET /api/admin/produk/:id:', err.message)
    res.status(500).json({
      success: false,
      message: 'Gagal memuat detail produk.'
    })
  }
})


// ─────────────────────────────────────────────
// POST /api/admin/produk
// Menambahkan produk baru ke katalog
// ─────────────────────────────────────────────
router.post('/produk', async (req, res) => {
  try {
    const {
      nama,
      kategori,
      harga_min,
      harga_max,
      tipe_harga,
      deskripsi,
      deskripsi_singkat,
      ukuran,
      image_url,
      image_url_2,
      image_url_3,
      image_url_4,
      status_stok
    } = req.body

    const cleanNama = String(nama || '').trim().slice(0, 255)
    const cleanKategori = String(kategori || '').trim().slice(0, 100)

    if (!cleanNama || !cleanKategori || harga_min === undefined) {
      return res.status(400).json({
        success: false,
        message: 'Data tidak lengkap. Diperlukan: nama, kategori, harga_min.'
      })
    }

    const parsedMin = Math.round(Number(harga_min))
    const parsedMax = harga_max !== undefined && harga_max !== '' ? Math.round(Number(harga_max)) : parsedMin

    if (!Number.isSafeInteger(parsedMin) || parsedMin < 0 || parsedMin > 100000000000 ||
        !Number.isSafeInteger(parsedMax) || parsedMax < 0 || parsedMax > 100000000000) {
      return res.status(400).json({
        success: false,
        message: 'Harga jual atau harga modal tidak valid.'
      })
    }

    const urls = [image_url, image_url_2, image_url_3, image_url_4].map(u => sanitizeHttpUrl(u, true))
    if (urls.some(u => u === null)) {
      return res.status(400).json({
        success: false,
        message: 'URL gambar tidak valid. Gunakan URL http/https atau path gambar resmi.'
      })
    }

    const allowedStok = ['ready', 'preorder', 'custom']
    const cleanStok = allowedStok.includes(status_stok) ? status_stok : 'ready'

    const { data, error } = await supabase
      .from('products')
      .insert({
        nama: cleanNama,
        kategori: cleanKategori,
        harga_min: parsedMin,
        harga_max: parsedMax,
        tipe_harga: ['fixed', 'range', 'preorder'].includes(tipe_harga) ? tipe_harga : 'fixed',
        deskripsi: String(deskripsi || '').slice(0, 10000),
        deskripsi_singkat: String(deskripsi_singkat || '').slice(0, 1000),
        ukuran: String(ukuran || '').trim().slice(0, 500),
        image_url: urls[0],
        image_url_2: urls[1],
        image_url_3: urls[2],
        image_url_4: urls[3],
        status_stok: cleanStok,
        is_active: true
      })
      .select()

    if (error) throw error

    invalidateProductCache()
    res.status(201).json({
      success: true,
      message: '✅ Produk berhasil ditambahkan!',
      data: data[0]
    })
  } catch (err) {
    console.error('Supabase Insert Product Error:', err.message)
    res.status(500).json({
      success: false,
      message: 'Gagal menambahkan produk.'
    })
  }
})


// ─────────────────────────────────────────────
// PUT /api/admin/produk/:id/status
// Toggle status is_active produk
// ─────────────────────────────────────────────
router.put('/produk/:id/status', async (req, res) => {
  try {
    const { id } = req.params
    const is_active = Boolean(req.body.is_active)

    const { data, error } = await supabase
      .from('products')
      .update({ is_active })
      .eq('id', id)
      .select()

    if (error) throw error
    if (!data || data.length === 0) {
      return res.status(404).json({ success: false, message: 'Produk tidak ditemukan.' })
    }

    invalidateProductCache()
    res.json({
      success: true,
      message: `Status produk berhasil diubah menjadi ${is_active ? 'Aktif' : 'Tidak Aktif'}`,
      data: data[0]
    })
  } catch (err) {
    console.error('Error PUT /api/admin/produk/:id/status:', err.message)
    res.status(500).json({
      success: false,
      message: 'Gagal mengubah status produk.'
    })
  }
})


// ─────────────────────────────────────────────
// PUT /api/admin/produk/:id
// Update data produk (whitelist kolom + validasi tipe/URL ketat)
// ─────────────────────────────────────────────
router.put('/produk/:id', async (req, res) => {
  try {
    const { id } = req.params
    const body = req.body || {}

    const updates = {}

    if (body.nama !== undefined) {
      const cleanNama = String(body.nama).trim().slice(0, 255)
      if (!cleanNama) return res.status(400).json({ success: false, message: 'Nama produk tidak boleh kosong.' })
      updates.nama = cleanNama
    }
    if (body.kategori !== undefined) {
      const cleanKat = String(body.kategori).trim().slice(0, 100)
      if (!cleanKat) return res.status(400).json({ success: false, message: 'Kategori tidak boleh kosong.' })
      updates.kategori = cleanKat
    }
    if (body.harga_min !== undefined) {
      const v = Math.round(Number(body.harga_min))
      if (!Number.isSafeInteger(v) || v < 0 || v > 100000000000) {
        return res.status(400).json({ success: false, message: 'Harga jual tidak valid.' })
      }
      updates.harga_min = v
    }
    if (body.harga_max !== undefined) {
      const v = Math.round(Number(body.harga_max))
      if (!Number.isSafeInteger(v) || v < 0 || v > 100000000000) {
        return res.status(400).json({ success: false, message: 'Harga modal tidak valid.' })
      }
      updates.harga_max = v
    }
    if (body.tipe_harga !== undefined) {
      updates.tipe_harga = ['fixed', 'range', 'preorder'].includes(body.tipe_harga) ? body.tipe_harga : 'fixed'
    }
    if (body.deskripsi !== undefined) updates.deskripsi = String(body.deskripsi || '').slice(0, 10000)
    if (body.deskripsi_singkat !== undefined) updates.deskripsi_singkat = String(body.deskripsi_singkat || '').slice(0, 1000)
    if (body.ukuran !== undefined) updates.ukuran = String(body.ukuran || '').trim().slice(0, 500)
    if (body.status_stok !== undefined) {
      updates.status_stok = ['ready', 'preorder', 'custom'].includes(body.status_stok) ? body.status_stok : 'ready'
    }
    if (body.is_active !== undefined) updates.is_active = Boolean(body.is_active)

    for (const imgField of ['image_url', 'image_url_2', 'image_url_3', 'image_url_4']) {
      if (body[imgField] !== undefined) {
        const cleanUrl = sanitizeHttpUrl(body[imgField], true)
        if (cleanUrl === null) {
          return res.status(400).json({ success: false, message: `URL ${imgField} tidak valid.` })
        }
        updates[imgField] = cleanUrl
      }
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ success: false, message: 'Tidak ada data yang diperbarui.' })
    }

    const { data, error } = await supabase
      .from('products')
      .update(updates)
      .eq('id', id)
      .select()

    if (error) throw error
    if (!data || data.length === 0) {
      return res.status(404).json({ success: false, message: 'Produk tidak ditemukan.' })
    }

    invalidateProductCache()
    res.json({
      success: true,
      message: '✅ Produk berhasil diperbarui!',
      data: data[0]
    })
  } catch (err) {
    console.error('Error PUT /api/admin/produk/:id:', err.message)
    res.status(500).json({
      success: false,
      message: 'Gagal memperbarui produk.'
    })
  }
})


// ─────────────────────────────────────────────
// DELETE /api/admin/produk/:id
// Hapus data produk
// ─────────────────────────────────────────────
router.delete('/produk/:id', async (req, res) => {
  try {
    const { id } = req.params

    const { error } = await supabase
      .from('products')
      .delete()
      .eq('id', id)

    if (error) throw error

    invalidateProductCache()
    res.json({
      success: true,
      message: '🗑️ Produk berhasil dihapus!'
    })
  } catch (err) {
    const isFkError = err.code === '23503' || (err.message && err.message.includes('foreign key constraint'))
    res.status(isFkError ? 400 : 500).json({
      success: false,
      message: isFkError
        ? 'Produk ini sudah pernah dipesan pelanggan sehingga tidak bisa dihapus. Silakan nonaktifkan statusnya saja.'
        : 'Gagal menghapus produk.',
      error: isFkError ? 'foreign key constraint' : undefined
    })
  }
})


// ─────────────────────────────────────────────
// GET /api/admin/dashboard
// Mengambil rekapan semua pesanan (biasa & kustom) untuk dasbor & notifikasi
// ─────────────────────────────────────────────
router.get('/dashboard', async (req, res) => {
  try {
    const { from, to } = parseListPagination(req.query)

    const query1 = supabase
      .from('orders')
      .select('id, nama_pembeli, telepon, total_tagihan, status, created_at')
      .order('created_at', { ascending: false })
      .range(from, to)

    const query2 = supabase
      .from('custom_orders')
      .select('id, nama_pembeli, telepon, total_tagihan, status, created_at')
      .order('created_at', { ascending: false })
      .range(from, to)

    const [res1, res2] = await Promise.all([query1, query2])

    if (res1.error) throw res1.error
    if (res2.error) throw res2.error

    const normalizedCustom = (res2.data || []).map(o => ({
      ...o,
      status: o.status === 'pending' ? 'pending_payment' : o.status,
      is_custom: true
    }))

    const combinedData = [...(res1.data || []), ...normalizedCustom]
      .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))

    res.json({
      success: true,
      count: combinedData.length,
      data: combinedData
    })
  } catch (err) {
    console.error('Error GET /api/admin/dashboard:', err.message)
    res.status(500).json({
      success: false,
      message: 'Gagal mengambil data dashboard.'
    })
  }
})


// ─────────────────────────────────────────────
// GET /api/admin/orders
// Mengambil pesanan reguler berpaginasi beserta pembayaran (chunked .in() + error check)
// ─────────────────────────────────────────────
router.get('/orders', async (req, res) => {
  try {
    const { page, limit, from, to } = parseListPagination(req.query)

    const { data: orders, error } = await supabase
      .from('orders')
      .select(`
        id,
        nama_pembeli,
        telepon,
        provinsi,
        kabupaten,
        kecamatan,
        desa,
        alamat_lengkap,
        total_tagihan,
        status,
        created_at,
        order_items (
          qty,
          ukuran,
          harga_disepakati,
          products ( nama )
        )
      `)
      .order('created_at', { ascending: false })
      .range(from, to)

    if (error) throw error

    const orderIds = (orders || []).map(o => o.id)
    const paymentsMap = {}
    if (orderIds.length > 0) {
      const paymentsData = await fetchInChunks(
        'payments',
        'id, order_id, nama_pengirim, bank_pengirim, no_rekening, tanggal_transfer, nominal, catatan, bukti_url, status_verifikasi, created_at',
        'order_id',
        orderIds,
        { column: 'created_at', ascending: false }
      )

      paymentsData.sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
      const signedPayments = await signPaymentProofs(supabase, paymentsData)
      signedPayments.forEach(p => {
        if (!paymentsMap[p.order_id]) paymentsMap[p.order_id] = []
        paymentsMap[p.order_id].push(p)
      })
    }

    const data = (orders || []).map(o => ({
      ...o,
      payments: paymentsMap[o.id] || []
    }))

    res.json({
      success: true,
      page,
      limit,
      count: data.length,
      data
    })
  } catch (err) {
    console.error('Error GET /api/admin/orders:', err.message)
    res.status(500).json({
      success: false,
      message: 'Gagal mengambil data pesanan.'
    })
  }
})


// ─────────────────────────────────────────────
// PUT /api/admin/orders/:id/status
// Update status pesanan reguler
// ─────────────────────────────────────────────
router.put('/orders/:id/status', async (req, res) => {
  try {
    const { id } = req.params
    const { status } = req.body

    const allowedStatuses = ['pending_payment', 'waiting_verification', 'paid', 'processing', 'shipped', 'completed', 'cancelled']
    if (!status || !allowedStatuses.includes(status)) {
      return res.status(400).json({
        success: false,
        message: `Status tidak valid. Gunakan salah satu dari: ${allowedStatuses.join(', ')}`
      })
    }

    const { error } = await supabase
      .from('orders')
      .update({ status })
      .eq('id', id)

    if (error) throw error

    if (['paid', 'processing', 'shipped', 'completed'].includes(status)) {
      await supabase
        .from('payments')
        .update({ status_verifikasi: true })
        .eq('order_id', id)
    }

    invalidateProductCache()
    res.json({
      success: true,
      message: `Status order "${id}" berhasil diubah menjadi "${status}".`
    })
  } catch (err) {
    console.error('Update order status error:', err.message)
    res.status(500).json({
      success: false,
      message: 'Gagal mengubah status pesanan.'
    })
  }
})


// ─────────────────────────────────────────────
// POST /api/admin/order
// Input pesanan manual dari admin (Sesi 2 & 3)
// ─────────────────────────────────────────────
router.post('/order', async (req, res) => {
  try {
    const { nama_pembeli, telepon, provinsi, kabupaten, kecamatan, desa, alamat_lengkap, items } = req.body

    const cleanNama = String(nama_pembeli || '').trim().slice(0, 150)
    const cleanTelepon = String(telepon || '').trim()

    if (!cleanNama || !isValidPhone(cleanTelepon) || !items || !Array.isArray(items) || items.length === 0 || items.length > 50) {
      return res.status(400).json({
        success: false,
        message: 'Data tidak lengkap atau tidak valid. Diperlukan: nama_pembeli, telepon, dan 1-50 items.'
      })
    }

    let totalTagihan = 0
    const normalizedItems = []
    for (const item of items) {
      const qty = Number(item.qty)
      const harga = Math.round(Number(item.harga_disepakati))
      if (
        !item.product_id ||
        !Number.isInteger(qty) || qty < 1 || qty > 1000 ||
        !Number.isSafeInteger(harga) || harga < 0 || harga > 100000000000
      ) {
        return res.status(400).json({
          success: false,
          message: 'Setiap item harus memiliki product_id, qty (1-1000), dan harga_disepakati yang valid.'
        })
      }
      totalTagihan += harga * qty
      normalizedItems.push({
        product_id: item.product_id,
        qty,
        ukuran: String(item.ukuran || item.size || '').trim().slice(0, 100),
        harga_disepakati: harga
      })
    }

    let orderId = null
    for (let attempt = 0; attempt < 5; attempt++) {
      const candidateId = generateOrderId('BMA')
      const { error: orderErr } = await supabase
        .from('orders')
        .insert({
          id: candidateId,
          nama_pembeli: cleanNama,
          telepon: cleanTelepon,
          provinsi: provinsi ? String(provinsi).trim().slice(0, 100) : null,
          kabupaten: kabupaten ? String(kabupaten).trim().slice(0, 100) : null,
          kecamatan: kecamatan ? String(kecamatan).trim().slice(0, 100) : null,
          desa: desa ? String(desa).trim().slice(0, 100) : null,
          alamat_lengkap: alamat_lengkap ? String(alamat_lengkap).trim().slice(0, 500) : null,
          total_tagihan: totalTagihan,
          status: 'pending_payment'
        })

      if (!orderErr) {
        orderId = candidateId
        break
      }
      if (orderErr.code !== '23505') throw orderErr
    }

    if (!orderId) throw new Error('Gagal menghasilkan ID pesanan unik.')

    const orderItemsData = normalizedItems.map(item => ({ order_id: orderId, ...item }))
    const { error: itemsErr } = await supabase
      .from('order_items')
      .insert(orderItemsData)

    if (itemsErr) {
      await supabase.from('orders').delete().eq('id', orderId)
      throw itemsErr
    }

    res.status(201).json({
      success: true,
      message: '✅ Pesanan manual berhasil dicatat oleh admin!',
      data: {
        order_id: orderId,
        nama_pembeli: cleanNama,
        telepon: cleanTelepon,
        total_tagihan: totalTagihan,
        jumlah_item: items.length,
        status: 'pending_payment',
        dicatat_oleh: req.admin.username
      }
    })
  } catch (err) {
    console.error('Error POST /api/admin/order:', err.message)
    res.status(500).json({
      success: false,
      message: 'Gagal mencatat pesanan manual.'
    })
  }
})


// ─────────────────────────────────────────────
// GET /api/admin/verifikasi
// Menampilkan antrean bukti transfer yang belum diverifikasi
// ─────────────────────────────────────────────
router.get('/verifikasi', async (req, res) => {
  try {
    const { page, limit, from, to } = parseListPagination(req.query)

    const { data: payments, error } = await supabase
      .from('payments')
      .select('id, order_id, bank_pengirim, nominal, bukti_url, status_verifikasi, created_at')
      .eq('status_verifikasi', false)
      .order('created_at', { ascending: true })
      .range(from, to)

    if (error) throw error

    const orderIds = [...new Set((payments || []).map(p => p.order_id).filter(Boolean))]
    const ordersMap = {}

    if (orderIds.length > 0) {
      const [normalRows, customRows] = await Promise.all([
        fetchInChunks('orders', 'id, nama_pembeli, telepon, total_tagihan, status', 'id', orderIds),
        fetchInChunks('custom_orders', 'id, nama_pembeli, telepon, total_tagihan, status', 'id', orderIds)
      ])
      normalRows.forEach(o => { ordersMap[o.id] = o })
      customRows.forEach(o => { ordersMap[o.id] = o })
    }

    const signedPayments = await signPaymentProofs(supabase, payments || [])
    const data = signedPayments.map(p => ({
      ...p,
      orders: ordersMap[p.order_id] || null
    }))

    res.json({
      success: true,
      page,
      limit,
      count: data.length,
      message: data.length > 0
        ? `📋 Ada ${data.length} bukti transfer menunggu verifikasi.`
        : '✅ Tidak ada bukti transfer yang perlu diverifikasi.',
      data
    })
  } catch (err) {
    console.error('Error GET /api/admin/verifikasi:', err.message)
    res.status(500).json({
      success: false,
      message: 'Gagal mengambil antrean verifikasi.'
    })
  }
})


// ─────────────────────────────────────────────
// PUT /api/admin/verifikasi/:id
// Checklist persetujuan/penolakan pembayaran
// ─────────────────────────────────────────────
router.put('/verifikasi/:id', async (req, res) => {
  try {
    const { id } = req.params
    const { aksi } = req.body

    if (!aksi || !['approve', 'reject'].includes(aksi)) {
      return res.status(400).json({
        success: false,
        message: 'Aksi harus berisi "approve" atau "reject".'
      })
    }

    const { data: payment, error: payErr } = await supabase
      .from('payments')
      .select('id, order_id')
      .eq('id', id)
      .single()

    if (payErr || !payment) {
      return res.status(404).json({
        success: false,
        message: `Data pembayaran dengan ID "${id}" tidak ditemukan.`
      })
    }

    const targetTable = String(payment.order_id).startsWith('BMA-K-') ? 'custom_orders' : 'orders'

    if (aksi === 'approve') {
      const { error: updatePayErr } = await supabase
        .from('payments')
        .update({ status_verifikasi: true })
        .eq('id', id)

      if (updatePayErr) throw updatePayErr

      const { error: updateOrderErr } = await supabase
        .from(targetTable)
        .update({ status: 'paid' })
        .eq('id', payment.order_id)

      if (updateOrderErr) throw updateOrderErr

      invalidateProductCache()
      res.json({
        success: true,
        message: `✅ Pembayaran untuk order "${payment.order_id}" telah DISETUJUI dan dicatat sebagai LUNAS.`,
        data: {
          payment_id: id,
          order_id: payment.order_id,
          status_verifikasi: true,
          status_order: 'paid'
        }
      })
    } else {
      const { error: updateOrderErr } = await supabase
        .from(targetTable)
        .update({ status: 'cancelled' })
        .eq('id', payment.order_id)

      if (updateOrderErr) throw updateOrderErr

      res.json({
        success: true,
        message: `❌ Pembayaran untuk order "${payment.order_id}" telah DITOLAK. Status order diubah ke CANCELLED.`,
        data: {
          payment_id: id,
          order_id: payment.order_id,
          status_verifikasi: false,
          status_order: 'cancelled'
        }
      })
    }
  } catch (err) {
    console.error('Error PUT /api/admin/verifikasi/:id:', err.message)
    res.status(500).json({
      success: false,
      message: 'Gagal memproses verifikasi.'
    })
  }
})


// ─────────────────────────────────────────────
// GET /api/admin/laporan
// Rekapan penjualan untuk grafik dashboard admin
// Opsional filter: ?bulan=2026-10 atau ?from=2026-10-01&to=2026-10-31
// ─────────────────────────────────────────────
router.get('/laporan', async (req, res) => {
  try {
    const { bulan, from, to } = req.query

    let query1 = supabase
      .from('orders')
      .select('id, nama_pembeli, telepon, total_tagihan, status, created_at, order_items (qty, ukuran, harga_disepakati, products (nama, kategori))')
      .in('status', ['paid', 'processing', 'shipped', 'completed'])

    let query2 = supabase
      .from('custom_orders')
      .select('id, nama_pembeli, telepon, total_tagihan, status, created_at, nama_produk, deskripsi')
      .in('status', ['paid', 'processing', 'shipped', 'completed'])

    let periodeLabel = 'Seluruh waktu'

    if (from || to) {
      if (from) {
        if (!isValidIsoDate(from)) {
          return res.status(400).json({ success: false, message: 'Format tanggal "from" harus YYYY-MM-DD.' })
        }
        const fromIso = new Date(`${String(from).trim()}T00:00:00.000Z`).toISOString()
        query1 = query1.gte('created_at', fromIso)
        query2 = query2.gte('created_at', fromIso)
      }
      if (to) {
        if (!isValidIsoDate(to)) {
          return res.status(400).json({ success: false, message: 'Format tanggal "to" harus YYYY-MM-DD.' })
        }
        const toIso = new Date(`${String(to).trim()}T23:59:59.999Z`).toISOString()
        query1 = query1.lte('created_at', toIso)
        query2 = query2.lte('created_at', toIso)
      }
      periodeLabel = `${from || 'Awal'} s/d ${to || 'Sekarang'}`
    } else if (bulan) {
      if (!isValidYearMonth(bulan)) {
        return res.status(400).json({ success: false, message: 'Format parameter "bulan" harus YYYY-MM.' })
      }
      const [year, month] = String(bulan).trim().split('-').map(Number)
      const startDate = new Date(Date.UTC(year, month - 1, 1)).toISOString()
      const endDate = new Date(Date.UTC(year, month, 1)).toISOString()
      query1 = query1.gte('created_at', startDate).lt('created_at', endDate)
      query2 = query2.gte('created_at', startDate).lt('created_at', endDate)
      periodeLabel = String(bulan).trim()
    }

    const [res1, res2] = await Promise.all([query1, query2])

    if (res1.error) throw res1.error
    if (res2.error) throw res2.error

    const combinedData = [...(res1.data || []), ...(res2.data || [])]
      .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))

    const totalPendapatan = combinedData.reduce((sum, order) => sum + (Number(order.total_tagihan) || 0), 0)
    const totalTransaksi = combinedData.length

    res.json({
      success: true,
      message: `📊 Laporan penjualan (${periodeLabel}): ${totalTransaksi} transaksi lunas.`,
      ringkasan: {
        total_transaksi: totalTransaksi,
        total_pendapatan: totalPendapatan,
        periode: periodeLabel
      },
      data: combinedData
    })
  } catch (err) {
    console.error('Error GET /api/admin/laporan:', err.message)
    res.status(500).json({
      success: false,
      message: 'Gagal mengambil laporan penjualan.'
    })
  }
})


// ─────────────────────────────────────────────
// GET /api/admin/profile
// Ambil profil admin yang sedang login
// ─────────────────────────────────────────────
router.get('/profile', async (req, res) => {
  try {
    const adminId = req.admin.id

    const { data: admin, error } = await supabase
      .from('admins')
      .select('id, username, whatsapp, avatar_url')
      .eq('id', adminId)
      .single()

    if (error || !admin) {
      return res.status(404).json({ success: false, message: 'Admin tidak ditemukan.' })
    }

    res.json({
      success: true,
      data: {
        id: admin.id,
        username: admin.username,
        whatsapp: admin.whatsapp || '6287846725184',
        avatar_url: admin.avatar_url || null
      }
    })
  } catch (err) {
    console.error('Error GET /api/admin/profile:', err.message)
    res.status(500).json({ success: false, message: 'Gagal mengambil profil admin.' })
  }
})


// ─────────────────────────────────────────────
// PUT /api/admin/profile
// Update akun admin yang sedang login:
// - Perubahan password, username, atau whatsapp WAJIB verifikasi current_password + lockout
// - Perubahan password/username merotasi token_version dengan CAS pada req.admin.token_version
// - JWT baru HANYA diterbitkan ketika token_version dirotasi (bukan perpanjangan tak terbatas)
// ─────────────────────────────────────────────
router.put('/profile', adminProfileLimiter, async (req, res) => {
  try {
    const adminId = req.admin.id
    const sessionTokenVersion = req.admin.token_version || 1
    const { username, whatsapp, password, current_password, avatar_url } = req.body || {}

    const { data: currentAdmin, error: fetchErr } = await supabase
      .from('admins')
      .select('id, username, whatsapp, password_hash, token_version')
      .eq('id', adminId)
      .single()

    if (fetchErr || !currentAdmin) {
      return res.status(404).json({ success: false, message: 'Admin tidak ditemukan.' })
    }

    if ((currentAdmin.token_version || 1) !== sessionTokenVersion) {
      return res.status(401).json({
        success: false,
        message: '⛔ Sesi Anda telah berakhir atau dicabut. Silakan login ulang.'
      })
    }

    const updates = {}
    let usernameChanged = false
    let whatsappChanged = false
    let passwordChanged = false
    let rawNewPass = ''

    if (username !== undefined) {
      const cleanUser = asTrimmedString(username, 50)
      if (!cleanUser || !/^[a-zA-Z0-9._-]{3,50}$/.test(cleanUser) || cleanUser.startsWith('admin_disabled_')) {
        return res.status(400).json({
          success: false,
          message: 'Username harus 3–50 karakter (huruf, angka, titik, garis bawah, atau tanda hubung).'
        })
      }
      if (cleanUser !== currentAdmin.username) {
        usernameChanged = true
        updates.username = cleanUser
      }
    }

    if (whatsapp !== undefined) {
      const cleanWa = asTrimmedString(whatsapp, 25)
      if (!cleanWa || !isValidPhone(cleanWa)) {
        return res.status(400).json({ success: false, message: 'Format nomor WhatsApp tidak valid.' })
      }
      if (cleanWa !== (currentAdmin.whatsapp || '')) {
        whatsappChanged = true
        updates.whatsapp = cleanWa
      }
    }

    if (password !== undefined && password !== null && password !== '') {
      if (typeof password !== 'string') {
        return res.status(400).json({ success: false, message: 'Format password baru tidak valid.' })
      }
      rawNewPass = password
      // Validasi kebijakan password SEBELUM bcrypt.compare (cegah silent password oracle & truncasi 72-byte bcrypt)
      if (rawNewPass.trim().length < 8 || Buffer.byteLength(rawNewPass, 'utf8') > 72) {
        return res.status(400).json({
          success: false,
          message: 'Password baru minimal 8 karakter (bukan spasi saja) dan maksimal 72 byte UTF-8.'
        })
      }
      passwordChanged = true
    }

    if (avatar_url !== undefined) {
      if (avatar_url === null || (typeof avatar_url === 'string' && avatar_url.trim() === '')) {
        updates.avatar_url = null
      } else {
        const cleanAvatar = sanitizeHttpUrl(avatar_url, false)
        if (!cleanAvatar) {
          return res.status(400).json({ success: false, message: 'URL foto profil tidak valid.' })
        }
        updates.avatar_url = cleanAvatar
      }
    }

    const requiresReauth = passwordChanged || usernameChanged || whatsappChanged
    if (requiresReauth) {
      const lockoutKey = `profile:${adminId}`
      const lockState = checkAccountLockout(lockoutKey)
      if (lockState.locked) {
        return res.status(429).json({
          success: false,
          message: '⛔ Terlalu banyak percobaan verifikasi password salah. Silakan tunggu 15 menit.'
        })
      }

      if (typeof current_password !== 'string' || !current_password || Buffer.byteLength(current_password, 'utf8') > 72) {
        return res.status(400).json({
          success: false,
          message: 'Masukkan Password Saat Ini untuk mengubah username, nomor WhatsApp, atau password.'
        })
      }

      const isCurrentValid = await bcrypt.compare(current_password, currentAdmin.password_hash)
      if (!isCurrentValid) {
        recordAccountFailure(lockoutKey)
        return res.status(400).json({
          success: false,
          message: 'Password Saat Ini salah.'
        })
      }
      clearAccountFailures(lockoutKey)
    }

    if (passwordChanged) {
      updates.password_hash = await bcrypt.hash(rawNewPass, 12)
    }

    const shouldRotateToken = passwordChanged || usernameChanged
    if (shouldRotateToken) {
      // Cabut seluruh sesi lama pada perangkat lain
      updates.token_version = sessionTokenVersion + 1
    }

    if (Object.keys(updates).length === 0) {
      return res.json({
        success: true,
        message: 'Tidak ada perubahan profil yang perlu disimpan.',
        data: {
          admin: {
            id: currentAdmin.id,
            username: currentAdmin.username,
            whatsapp: currentAdmin.whatsapp || '6287846725184',
            avatar_url: avatar_url !== undefined ? updates.avatar_url : undefined
          }
        }
      })
    }

    // Optimistic lock (CAS) menggunakan req.admin.token_version agar balapan dengan logout/rotasi tidak lolos
    const { data: updatedRows, error } = await supabase
      .from('admins')
      .update(updates)
      .eq('id', adminId)
      .eq('token_version', sessionTokenVersion)
      .select('id, username, whatsapp, avatar_url, token_version')

    if (error) {
      if (error.code === '23505') {
        return res.status(409).json({ success: false, message: 'Username sudah digunakan.' })
      }
      throw error
    }

    if (!Array.isArray(updatedRows) || updatedRows.length === 0) {
      return res.status(401).json({
        success: false,
        message: '⛔ Sesi telah berubah atau dicabut saat pembaruan berlangsung. Silakan login ulang.'
      })
    }

    const updatedAdmin = updatedRows[0]
    const responseData = {
      admin: {
        id: updatedAdmin.id,
        username: updatedAdmin.username,
        whatsapp: updatedAdmin.whatsapp || '6287846725184',
        avatar_url: updatedAdmin.avatar_url || null
      }
    }

    // Hanya terbitkan JWT baru bila token_version memang dirotasi pasca re-autentikasi
    if (shouldRotateToken) {
      responseData.token = signAdminToken(updatedAdmin)
    }

    res.json({
      success: true,
      message: '✅ Profil akun admin berhasil diperbarui!',
      data: responseData
    })
  } catch (err) {
    console.error('Error updating admin profile:', err.message)
    res.status(500).json({ success: false, message: 'Gagal mengupdate profil admin.' })
  }
})


// ─────────────────────────────────────────────
// GET /api/admin/custom-orders
// Mengambil daftar order kustom berpaginasi beserta bukti pembayarannya
// ─────────────────────────────────────────────
router.get('/custom-orders', async (req, res) => {
  try {
    const { page, limit, from, to } = parseListPagination(req.query)

    const { data: customOrders, error } = await supabase
      .from('custom_orders')
      .select('*')
      .order('created_at', { ascending: false })
      .range(from, to)

    if (error) throw error

    const orderIds = (customOrders || []).map(o => o.id)
    const paymentsMap = {}
    if (orderIds.length > 0) {
      const paymentsData = await fetchInChunks(
        'payments',
        'id, order_id, nama_pengirim, bank_pengirim, no_rekening, tanggal_transfer, nominal, catatan, bukti_url, status_verifikasi, created_at',
        'order_id',
        orderIds,
        { column: 'created_at', ascending: false }
      )

      paymentsData.sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
      const signedPayments = await signPaymentProofs(supabase, paymentsData)
      signedPayments.forEach(p => {
        if (!paymentsMap[p.order_id]) paymentsMap[p.order_id] = []
        paymentsMap[p.order_id].push(p)
      })
    }

    const data = (customOrders || []).map(o => ({
      ...o,
      status: o.status === 'pending' ? 'pending_payment' : o.status,
      payments: paymentsMap[o.id] || []
    }))

    res.json({
      success: true,
      page,
      limit,
      count: data.length,
      data
    })
  } catch (err) {
    console.error('Error GET /api/admin/custom-orders:', err.message)
    res.status(500).json({
      success: false,
      message: 'Gagal mengambil data order kustom.'
    })
  }
})


// ─────────────────────────────────────────────
// POST /api/admin/custom-order
// Menyimpan form tambah order kustom
// ─────────────────────────────────────────────
router.post('/custom-order', async (req, res) => {
  try {
    const {
      nama_pembeli, telepon, nama_produk, deskripsi,
      provinsi, kabupaten, kecamatan, desa,
      alamat_lengkap, lat, lng
    } = req.body

    if (!nama_pembeli || !telepon || !nama_produk || !provinsi || !kabupaten || !kecamatan || !desa || !alamat_lengkap || lat === undefined || lng === undefined) {
      return res.status(400).json({
        success: false,
        message: 'Mohon lengkapi semua field wajib.'
      })
    }

    const cleanTelepon = String(telepon).trim()
    const numLat = Number(lat)
    const numLng = Number(lng)

    if (!isValidPhone(cleanTelepon)) {
      return res.status(400).json({ success: false, message: 'Format nomor telepon tidak valid.' })
    }
    if (!Number.isFinite(numLat) || numLat < -90 || numLat > 90 || !Number.isFinite(numLng) || numLng < -180 || numLng > 180) {
      return res.status(400).json({ success: false, message: 'Koordinat lokasi peta tidak valid.' })
    }

    let insertedRow = null
    for (let attempt = 0; attempt < 5; attempt++) {
      const orderId = generateOrderId('BMA-K')
      const { data, error } = await supabase
        .from('custom_orders')
        .insert({
          id: orderId,
          nama_pembeli: String(nama_pembeli).trim().slice(0, 150),
          telepon: cleanTelepon,
          nama_produk: String(nama_produk).trim().slice(0, 255),
          deskripsi: deskripsi ? String(deskripsi).trim().slice(0, 5000) : '',
          provinsi: String(provinsi).trim().slice(0, 100),
          kabupaten: String(kabupaten).trim().slice(0, 100),
          kecamatan: String(kecamatan).trim().slice(0, 100),
          desa: String(desa).trim().slice(0, 100),
          alamat_lengkap: String(alamat_lengkap).trim().slice(0, 500),
          lat: numLat,
          lng: numLng,
          total_tagihan: 0,
          status: 'pending_payment'
        })
        .select()

      if (!error) {
        insertedRow = data[0]
        break
      }
      if (error.code !== '23505') throw error
    }

    if (!insertedRow) throw new Error('Gagal menghasilkan ID order kustom unik.')

    res.status(201).json({
      success: true,
      message: '✅ Order kustom berhasil disimpan!',
      data: insertedRow
    })
  } catch (err) {
    console.error('Error POST /api/admin/custom-order:', err.message)
    res.status(500).json({
      success: false,
      message: 'Gagal menyimpan order kustom.'
    })
  }
})


// ─────────────────────────────────────────────
// PUT /api/admin/custom-orders/:id/status
// Update status order kustom
// ─────────────────────────────────────────────
router.put('/custom-orders/:id/status', async (req, res) => {
  try {
    const { id } = req.params
    const { status } = req.body

    if (!status || !ALLOWED_ORDER_STATUSES.includes(status)) {
      return res.status(400).json({
        success: false,
        message: `Status tidak valid. Gunakan salah satu dari: ${ALLOWED_ORDER_STATUSES.join(', ')}`
      })
    }

    const { error } = await supabase
      .from('custom_orders')
      .update({ status })
      .eq('id', id)

    if (error) throw error

    if (['paid', 'processing', 'shipped', 'completed'].includes(status)) {
      await supabase
        .from('payments')
        .update({ status_verifikasi: true })
        .eq('order_id', id)
    }

    res.json({
      success: true,
      message: `Status order kustom berhasil diubah menjadi "${status}".`
    })
  } catch (err) {
    console.error('Error PUT /api/admin/custom-orders/:id/status:', err.message)
    res.status(500).json({
      success: false,
      message: 'Gagal mengubah status.'
    })
  }
})


// ─────────────────────────────────────────────
// PUT /api/admin/custom-orders/:id/price
// Update harga/total tagihan order kustom
// ─────────────────────────────────────────────
router.put('/custom-orders/:id/price', async (req, res) => {
  try {
    const { id } = req.params
    const parsedPrice = Number(String(req.body.total_tagihan || '').replace(/[^0-9]/g, ''))

    if (!Number.isSafeInteger(parsedPrice) || parsedPrice < 0 || parsedPrice > 100000000000) {
      return res.status(400).json({
        success: false,
        message: 'Nominal harga tidak valid.'
      })
    }

    const { error } = await supabase
      .from('custom_orders')
      .update({ total_tagihan: parsedPrice })
      .eq('id', id)

    if (error) throw error

    res.json({
      success: true,
      message: 'Harga berhasil diperbarui.'
    })
  } catch (err) {
    console.error('Error PUT /api/admin/custom-orders/:id/price:', err.message)
    res.status(500).json({
      success: false,
      message: 'Gagal mengubah harga.'
    })
  }
})

module.exports = router
