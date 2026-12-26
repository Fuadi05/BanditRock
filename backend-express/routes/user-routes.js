// ============================================
// routes/user-routes.js
// Endpoint publik untuk pembeli / customer
// ============================================

const crypto = require('crypto')
const express = require('express')
const multer = require('multer')
const supabase = require('../config/supabase')
const {
  generateOrderId,
  isValidOrderId,
  isValidPhone,
  validateFileMagicBytes,
  maskPhone,
  maskName,
  maskStreetAddress
} = require('../utils/security')
const {
  PROOFS_BUCKET,
  getFreshProducts,
  getStaleProducts,
  setCachedProducts
} = require('../utils/storage')

const router = express.Router()

// Kolom produk yang aman diekspos ke publik (TIDAK menyertakan harga_max / Harga Modal HPP)
const PUBLIC_PRODUCT_COLUMNS = 'id, nama, kategori, harga_min, tipe_harga, deskripsi, deskripsi_singkat, ukuran, image_url, image_url_2, image_url_3, image_url_4, status_stok, is_active, created_at'

async function loadActiveProductsWithSales() {
  const [prodRes, salesRes] = await Promise.all([
    supabase
      .from('products')
      .select(PUBLIC_PRODUCT_COLUMNS)
      .eq('is_active', true)
      .order('created_at', { ascending: false }),
    supabase
      .from('order_items')
      .select('product_id, qty, orders!inner(status)')
      .in('orders.status', ['paid', 'processing', 'shipped', 'completed'])
  ])

  if (prodRes.error) throw prodRes.error

  const soldMap = {}
  if (!salesRes.error && Array.isArray(salesRes.data)) {
    salesRes.data.forEach(row => {
      if (row && row.product_id) {
        soldMap[row.product_id] = (soldMap[row.product_id] || 0) + (Number(row.qty) || 0)
      }
    })
  }

  const enriched = (prodRes.data || []).map(p => ({
    ...p,
    sold_count: soldMap[p.id] || 0
  }))
  setCachedProducts(enriched)
  return enriched
}

// Konfigurasi multer: simpan file sementara di memori (buffer)
// sebelum diverifikasi magic bytes dan di-upload ke Supabase Storage
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 }, // Maks 5 MB, 1 file
  fileFilter: (req, file, cb) => {
    const allowedTypes = ['image/jpeg', 'image/png', 'image/jpg', 'image/webp', 'application/pdf']
    if (allowedTypes.includes(file.mimetype)) {
      cb(null, true)
    } else {
      cb(new Error('Format file tidak didukung. Gunakan JPG, PNG, WEBP, atau PDF.'))
    }
  }
})


// GET /api/settings/whatsapp
// Ambil nomor WhatsApp admin aktif untuk checkout
router.get('/settings/whatsapp', async (req, res) => {
  try {
    const { data: admins } = await supabase
      .from('admins')
      .select('username, whatsapp, avatar_url')
      .not('username', 'like', 'admin_disabled_%')
      .order('avatar_url', { ascending: false, nullsFirst: false })
      .limit(1)

    const admin = admins && admins.length > 0 ? admins[0] : null
    const wa = (admin && admin.whatsapp) ? admin.whatsapp : '6287846725184'
    res.json({ success: true, whatsapp: wa })
  } catch (err) {
    res.json({ success: true, whatsapp: '6287846725184' })
  }
})


// ─────────────────────────────────────────────
// GET /api/produk
// Menarik katalog produk aktif (dengan cache 5 menit + fallback stale & sold_count)
// Query params: ?kategori=Eksterior
// ─────────────────────────────────────────────
router.get('/produk', async (req, res) => {
  const kategoriFilter = req.query.kategori ? String(req.query.kategori).trim().slice(0, 100) : ''

  const respond = (products, cacheState) => {
    const filtered = kategoriFilter
      ? products.filter(p => p.kategori === kategoriFilter)
      : products
    res.setHeader('Cache-Control', 'public, max-age=300, stale-while-revalidate=900')
    res.setHeader('X-Catalog-Cache', cacheState)
    return res.json({
      success: true,
      count: filtered.length,
      data: filtered
    })
  }

  const fresh = getFreshProducts()
  if (fresh) {
    return respond(fresh, 'HIT')
  }

  try {
    const enriched = await loadActiveProductsWithSales()
    return respond(enriched, 'MISS')
  } catch (err) {
    console.error('Error GET /api/produk:', err.message)
    const stale = getStaleProducts()
    if (stale) {
      return respond(stale, 'STALE')
    }
    res.status(500).json({
      success: false,
      message: 'Gagal mengambil data produk.'
    })
  }
})


// ─────────────────────────────────────────────
// GET /api/produk/:id
// Menarik detail spesifik satu produk publik
// ─────────────────────────────────────────────
router.get('/produk/:id', async (req, res) => {
  const { id } = req.params

  const fresh = getFreshProducts()
  if (fresh) {
    const hit = fresh.find(p => p.id === id)
    if (hit) {
      res.setHeader('Cache-Control', 'public, max-age=300, stale-while-revalidate=900')
      res.setHeader('X-Catalog-Cache', 'HIT')
      return res.json({ success: true, data: hit })
    }
  }

  try {
    const { data, error } = await supabase
      .from('products')
      .select(PUBLIC_PRODUCT_COLUMNS)
      .eq('id', id)
      .eq('is_active', true)
      .single()

    if (error || !data) {
      return res.status(404).json({
        success: false,
        message: 'Produk tidak ditemukan.'
      })
    }

    res.setHeader('Cache-Control', 'public, max-age=300, stale-while-revalidate=900')
    res.json({ success: true, data })
  } catch (err) {
    console.error('Error GET /api/produk/:id:', err.message)
    const stale = getStaleProducts()
    const staleHit = stale && stale.find(p => p.id === id)
    if (staleHit) {
      res.setHeader('Cache-Control', 'public, max-age=60, stale-while-revalidate=600')
      res.setHeader('X-Catalog-Cache', 'STALE')
      return res.json({ success: true, data: staleHit })
    }
    res.status(500).json({
      success: false,
      message: 'Gagal mengambil detail produk.'
    })
  }
})


// ─────────────────────────────────────────────
// POST /api/order
// Membuat pesanan baru (Sesi 1 — Produk Pasti / Keranjang)
// ─────────────────────────────────────────────
router.post('/order', async (req, res) => {
  try {
    const {
      nama_pembeli,
      telepon,
      provinsi,
      kabupaten,
      kecamatan,
      desa,
      alamat_lengkap,
      items
    } = req.body

    const cleanNama = String(nama_pembeli || '').trim()
    const cleanTelepon = String(telepon || '').trim()

    // --- Validasi input ---
    if (!cleanNama || !cleanTelepon || !items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Data tidak lengkap. Diperlukan: nama_pembeli, telepon, dan items (array).'
      })
    }

    if (items.length > 50) {
      return res.status(400).json({
        success: false,
        message: 'Jumlah item dalam satu pesanan maksimal 50 baris.'
      })
    }

    if (cleanNama.length > 150 || !isValidPhone(cleanTelepon)) {
      return res.status(400).json({
        success: false,
        message: 'Nama pembeli atau format nomor telepon tidak valid.'
      })
    }

    // Validasi setiap item
    for (const item of items) {
      const qtyNum = Number(item.qty)
      if (!item.product_id || typeof item.product_id !== 'string' || !Number.isInteger(qtyNum) || qtyNum < 1 || qtyNum > 1000) {
        return res.status(400).json({
          success: false,
          message: 'Data item produk atau jumlah (qty) tidak valid.'
        })
      }
    }

    // --- Ambil harga katalog resmi dari database untuk setiap item ---
    const productIds = [...new Set(items.map(item => item.product_id))]

    const { data: products, error: prodErr } = await supabase
      .from('products')
      .select('id, harga_min, tipe_harga, is_active')
      .in('id', productIds)

    if (prodErr) throw prodErr

    const priceMap = {}
    products.forEach(p => {
      if (p.is_active !== false) {
        priceMap[p.id] = Number(p.harga_min) || 0
      }
    })

    // Hitung total tagihan sebelum menyimpan ke DB
    let totalTagihan = 0
    const normalizedItems = items.map(item => {
      const hargaSatuan = priceMap[item.product_id]
      if (hargaSatuan === undefined) {
        throw new Error(`PRODUCT_NOT_FOUND:${item.product_id}`)
      }
      const qty = Number(item.qty)
      const subtotal = hargaSatuan * qty
      totalTagihan += subtotal

      return {
        product_id: item.product_id,
        qty,
        ukuran: String(item.ukuran || item.size || '').trim().slice(0, 100),
        harga_disepakati: hargaSatuan
      }
    })

    if (!Number.isSafeInteger(totalTagihan) || totalTagihan < 0 || totalTagihan > 100000000000) {
      return res.status(400).json({
        success: false,
        message: 'Total tagihan pesanan melebihi batas wajar.'
      })
    }

    // --- Simpan order dengan Order ID entropi tinggi (retry jika terjadi kolisi PK) ---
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
      if (orderErr.code !== '23505') {
        throw orderErr
      }
    }

    if (!orderId) {
      throw new Error('Gagal menghasilkan ID pesanan unik.')
    }

    // --- Simpan detail item ke tabel order_items (rollback order jika gagal) ---
    const orderItemsData = normalizedItems.map(item => ({
      order_id: orderId,
      ...item
    }))

    const { error: itemsErr } = await supabase
      .from('order_items')
      .insert(orderItemsData)

    if (itemsErr) {
      await supabase.from('orders').delete().eq('id', orderId)
      throw itemsErr
    }

    res.status(201).json({
      success: true,
      message: '✅ Pesanan berhasil dibuat!',
      data: {
        order_id: orderId,
        nama_pembeli: cleanNama,
        telepon: cleanTelepon,
        total_tagihan: totalTagihan,
        jumlah_item: items.length,
        status: 'pending_payment'
      }
    })
  } catch (err) {
    if (err.message && err.message.startsWith('PRODUCT_NOT_FOUND:')) {
      return res.status(400).json({
        success: false,
        message: 'Salah satu produk di keranjang sudah tidak tersedia di katalog.'
      })
    }
    console.error('Error POST /api/order:', err.message)
    res.status(500).json({
      success: false,
      message: 'Gagal membuat pesanan.'
    })
  }
})


// ─────────────────────────────────────────────
// GET /api/order/track/:id
// Lacak pesanan secara real-time berdasarkan Order ID (dengan masking PII publik)
// ─────────────────────────────────────────────
router.get('/order/track/:id', async (req, res) => {
  try {
    const cleanId = String(req.params.id || '').trim().replace(/^#/, '')

    if (!isValidOrderId(cleanId)) {
      return res.status(400).json({
        success: false,
        message: 'Format ID Pesanan tidak valid.'
      })
    }

    let order = null
    let error = null

    if (cleanId.startsWith('BMA-K-')) {
      const result = await supabase
        .from('custom_orders')
        .select('id, nama_pembeli, telepon, total_tagihan, status, created_at, nama_produk, deskripsi, provinsi, kabupaten, alamat_lengkap')
        .eq('id', cleanId)
        .single()

      error = result.error
      if (result.data) {
        const hasAddress = Boolean(result.data.alamat_lengkap && String(result.data.alamat_lengkap).trim())
        order = {
          id: result.data.id,
          nama_pembeli: maskName(result.data.nama_pembeli),
          telepon: maskPhone(result.data.telepon),
          has_address: hasAddress,
          alamat_lengkap: hasAddress ? maskStreetAddress(result.data.alamat_lengkap) : null,
          kabupaten: result.data.kabupaten || null,
          provinsi: result.data.provinsi || null,
          total_tagihan: result.data.total_tagihan,
          status: result.data.status === 'pending' ? 'pending_payment' : result.data.status,
          created_at: result.data.created_at,
          order_items: [
            {
              qty: 1,
              ukuran: '',
              harga_disepakati: result.data.total_tagihan,
              products: {
                nama: `KUSTOM: ${result.data.nama_produk}`,
                image_url: null
              }
            }
          ]
        }
      }
    } else {
      const result = await supabase
        .from('orders')
        .select(`
          id,
          nama_pembeli,
          telepon,
          provinsi,
          kabupaten,
          alamat_lengkap,
          total_tagihan,
          status,
          created_at,
          order_items (
            qty,
            ukuran,
            harga_disepakati,
            products ( nama, image_url )
          )
        `)
        .eq('id', cleanId)
        .single()

      error = result.error
      if (result.data) {
        const hasAddress = Boolean(result.data.alamat_lengkap && String(result.data.alamat_lengkap).trim())
        order = {
          id: result.data.id,
          nama_pembeli: maskName(result.data.nama_pembeli),
          telepon: maskPhone(result.data.telepon),
          has_address: hasAddress,
          alamat_lengkap: hasAddress ? maskStreetAddress(result.data.alamat_lengkap) : null,
          kabupaten: result.data.kabupaten || null,
          provinsi: result.data.provinsi || null,
          total_tagihan: result.data.total_tagihan,
          status: result.data.status,
          created_at: result.data.created_at,
          order_items: result.data.order_items || []
        }
      }
    }

    if (error || !order) {
      return res.status(404).json({
        success: false,
        message: 'Pesanan tidak ditemukan. Periksa kembali nomor resi/order Anda.'
      })
    }

    res.json({
      success: true,
      data: order
    })
  } catch (err) {
    console.error('Track order error:', err.message)
    res.status(500).json({
      success: false,
      message: 'Gagal melacak pesanan.'
    })
  }
})


// ─────────────────────────────────────────────
// POST /api/pembayaran
// Upload bukti transfer dan catat konfirmasi pembayaran
// ─────────────────────────────────────────────
router.post('/pembayaran', upload.single('bukti'), async (req, res) => {
  try {
    const {
      order_id,
      nama_pengirim,
      bank_pengirim,
      no_rekening,
      tanggal_transfer,
      nominal,
      catatan,
      provinsi,
      kabupaten,
      kecamatan,
      desa,
      alamat_lengkap
    } = req.body
    const file = req.file

    // --- Validasi input dasar ---
    if (!order_id || !bank_pengirim || !nominal || !file) {
      return res.status(400).json({
        success: false,
        message: 'Data tidak lengkap. Diperlukan: order_id, bank_pengirim, nominal, dan file bukti transfer.'
      })
    }

    const cleanOrderId = String(order_id).trim().replace(/^#/, '')
    if (!isValidOrderId(cleanOrderId)) {
      return res.status(400).json({
        success: false,
        message: 'Format Nomor Order tidak valid.'
      })
    }

    // Validasi magic bytes (isi file asli, bukan sekadar header Content-Type)
    const verifiedFile = validateFileMagicBytes(file.buffer, file.mimetype, true)
    if (!verifiedFile.valid) {
      return res.status(400).json({
        success: false,
        message: verifiedFile.reason
      })
    }

    const cleanNamaPengirim = nama_pengirim ? String(nama_pengirim).trim().slice(0, 150) : null
    const cleanBank = String(bank_pengirim).trim().slice(0, 100)
    const cleanNoRek = no_rekening ? String(no_rekening).trim().slice(0, 100) : null
    const cleanTanggal = (tanggal_transfer && /^\d{4}-\d{2}-\d{2}$/.test(String(tanggal_transfer).trim()))
      ? String(tanggal_transfer).trim()
      : null
    const cleanCatatan = catatan ? String(catatan).trim().slice(0, 1000) : null
    const parsedNominal = Number(String(nominal).replace(/[^0-9]/g, ''))

    // Validasi nominal SEBELUM upload file ke storage (mencegah error 22003 & orphan file)
    if (!Number.isSafeInteger(parsedNominal) || parsedNominal <= 0 || parsedNominal > 100000000000) {
      return res.status(400).json({
        success: false,
        message: 'Nominal transfer tidak valid. Pastikan Anda memasukkan angka nominal Rupiah yang benar (bukan nomor rekening).'
      })
    }

    // --- Cek apakah order tersebut ada & statusnya masih bisa dibayar ---
    const isCustomOrder = cleanOrderId.startsWith('BMA-K-')
    const tableToCheck = isCustomOrder ? 'custom_orders' : 'orders'

    const { data: order, error: orderErr } = await supabase
      .from(tableToCheck)
      .select('id, status, provinsi, kabupaten, kecamatan, desa, alamat_lengkap')
      .eq('id', cleanOrderId)
      .single()

    if (orderErr || !order) {
      return res.status(404).json({
        success: false,
        message: `Order dengan ID "${cleanOrderId}" tidak ditemukan.`
      })
    }

    // Cegah manipulasi status jika order sudah lunas/diproses/dikirim/selesai/dibatalkan
    const allowedPaymentStatuses = ['pending', 'pending_payment', 'waiting_verification']
    if (!allowedPaymentStatuses.includes(order.status)) {
      return res.status(400).json({
        success: false,
        message: `Pesanan "${cleanOrderId}" sudah berstatus "${order.status}" dan tidak memerlukan konfirmasi pembayaran baru.`
      })
    }

    // Batasi spam upload bukti berulang pada order yang sama (maks 2 pengajuan belum terverifikasi)
    const { count: existingPendingPayments, error: countErr } = await supabase
      .from('payments')
      .select('id', { count: 'exact', head: true })
      .eq('order_id', cleanOrderId)
      .eq('status_verifikasi', false)

    if (countErr) throw countErr
    if ((existingPendingPayments || 0) >= 2) {
      return res.status(429).json({
        success: false,
        message: 'Bukti transfer untuk pesanan ini sudah dikirim dan sedang menunggu verifikasi admin. Hubungi admin via WhatsApp jika perlu revisi.'
      })
    }

    const hasExistingAddress = Boolean(order.alamat_lengkap && String(order.alamat_lengkap).trim())
    const cleanAlamatInput = alamat_lengkap ? String(alamat_lengkap).trim().slice(0, 500) : ''
    if (!hasExistingAddress && !cleanAlamatInput) {
      return res.status(400).json({
        success: false,
        message: 'Alamat pengiriman untuk pesanan ini belum tercatat. Mohon isi kolom Alamat Pengiriman.'
      })
    }

    // Nama file menggunakan sufiks acak kriptografis (12 hex char) & ekstensi dari magic bytes asli
    const randomHex = crypto.randomBytes(6).toString('hex')
    const fileName = `${cleanOrderId}_${Date.now()}_${randomHex}.${verifiedFile.ext}`

    // --- Upload file bukti ke Supabase Storage bucket privat "bukti-transfer" ---
    const { error: uploadErr } = await supabase.storage
      .from(PROOFS_BUCKET)
      .upload(fileName, file.buffer, {
        contentType: verifiedFile.mime,
        cacheControl: '3600',
        upsert: false
      })

    if (uploadErr) {
      console.error('Supabase storage upload error:', uploadErr.message)
      throw uploadErr
    }

    // Simpan path relatif di bucket privat (admin akan menerima signed URL sementara)
    const storedProofPath = fileName

    // --- Simpan data pembayaran lengkap ke tabel payments ---
    const { error: payErr } = await supabase
      .from('payments')
      .insert({
        order_id: cleanOrderId,
        nama_pengirim: cleanNamaPengirim,
        bank_pengirim: cleanBank,
        no_rekening: cleanNoRek,
        tanggal_transfer: cleanTanggal,
        nominal: parsedNominal,
        catatan: cleanCatatan,
        bukti_url: storedProofPath,
        status_verifikasi: false
      })

    if (payErr) {
      console.error('Supabase payments insert error:', payErr.message)
      await supabase.storage.from(PROOFS_BUCKET).remove([fileName])
      throw payErr
    }

    // --- Ubah status order menjadi "waiting_verification" ---
    // Keamanan: HANYA isi alamat jika pesanan belum memiliki alamat (cegah pembajakan alamat pengiriman)
    const orderUpdates = { status: 'waiting_verification' }
    if (!hasExistingAddress && cleanAlamatInput) {
      orderUpdates.alamat_lengkap = cleanAlamatInput
      if (provinsi && String(provinsi).trim()) orderUpdates.provinsi = String(provinsi).trim().slice(0, 100)
      if (kabupaten && String(kabupaten).trim()) orderUpdates.kabupaten = String(kabupaten).trim().slice(0, 100)
      if (kecamatan && String(kecamatan).trim()) orderUpdates.kecamatan = String(kecamatan).trim().slice(0, 100)
      if (desa && String(desa).trim()) orderUpdates.desa = String(desa).trim().slice(0, 100)
    }

    const { error: updateErr } = await supabase
      .from(tableToCheck)
      .update(orderUpdates)
      .eq('id', cleanOrderId)

    if (updateErr) {
      console.error(`Supabase ${tableToCheck} update error:`, updateErr.message)
      throw updateErr
    }

    res.status(201).json({
      success: true,
      message: '✅ Bukti pembayaran berhasil diupload! Silakan tunggu verifikasi admin (maks 1x24 jam).',
      data: {
        order_id: cleanOrderId,
        bank_pengirim: cleanBank,
        nominal: parsedNominal,
        bukti_terupload: true,
        status: 'waiting_verification'
      }
    })
  } catch (err) {
    console.error('Gagal /api/pembayaran:', err.message)
    res.status(500).json({
      success: false,
      message: 'Gagal mengupload bukti pembayaran.'
    })
  }
})


module.exports = router
