// ============================================
// utils/storage.js
// Pemisahan bucket Storage (publik vs privat),
// signed URL untuk bukti transfer, & cache katalog produk
// ============================================

const PRODUCTS_BUCKET = 'products-public'
const PROOFS_BUCKET = 'bukti-transfer'
const SIGNED_URL_TTL_SECONDS = 3600 // 1 jam

const CACHE_TTL_MS = 5 * 60 * 1000 // 5 menit segar

const productCache = {
  data: null,
  fetchedAt: 0
}

function getFreshProducts() {
  if (productCache.data && (Date.now() - productCache.fetchedAt) < CACHE_TTL_MS) {
    return productCache.data
  }
  return null
}

function getStaleProducts() {
  return productCache.data
}

function setCachedProducts(list) {
  productCache.data = Array.isArray(list) ? list : []
  productCache.fetchedAt = Date.now()
}

function invalidateProductCache() {
  productCache.data = null
  productCache.fetchedAt = 0
}

/**
 * Mengekstrak path objek di dalam bucket privat `bukti-transfer`
 * dari nilai `payments.bukti_url` baik yang berupa nama file relatif
 * maupun URL lama berbentuk `/storage/v1/object/public/bukti-transfer/...`.
 */
function extractProofObjectPath(rawBuktiUrl) {
  if (!rawBuktiUrl || typeof rawBuktiUrl !== 'string') return null
  const trimmed = rawBuktiUrl.trim()
  if (!trimmed) return null

  const markers = [
    '/storage/v1/object/public/bukti-transfer/',
    '/storage/v1/object/sign/bukti-transfer/',
    '/storage/v1/object/authenticated/bukti-transfer/'
  ]
  for (const marker of markers) {
    const idx = trimmed.indexOf(marker)
    if (idx !== -1) {
      const after = trimmed.slice(idx + marker.length).split('?')[0]
      return decodeURIComponent(after).replace(/^\/+/, '') || null
    }
  }

  // Jika sudah tersimpan sebagai path relatif (mis. "BMA-2026....jpg" atau "bukti-transfer/BMA-....jpg")
  if (!/^https?:\/\//i.test(trimmed)) {
    const normalized = trimmed.replace(/^\/+/, '').replace(/^bukti-transfer\//, '')
    if (normalized && !normalized.includes('..')) {
      return normalized
    }
  }

  return null
}

/**
 * Mengubah `bukti_url` pada daftar objek pembayaran menjadi signed URL berbatas waktu
 * (khusus endpoint admin yang sudah terautentikasi).
 */
async function signPaymentProofs(supabase, payments) {
  if (!Array.isArray(payments) || payments.length === 0) return payments || []

  const pathEntries = payments.map(p => extractProofObjectPath(p.bukti_url))
  const uniquePaths = [...new Set(pathEntries.filter(Boolean))]
  if (uniquePaths.length === 0) return payments

  const signedMap = {}
  try {
    const { data, error } = await supabase.storage
      .from(PROOFS_BUCKET)
      .createSignedUrls(uniquePaths, SIGNED_URL_TTL_SECONDS)

    if (!error && Array.isArray(data)) {
      data.forEach(item => {
        if (item && item.path && item.signedUrl) {
          signedMap[item.path] = item.signedUrl
        }
      })
    } else {
      // Fallback per file jika batch error
      await Promise.all(uniquePaths.map(async (objPath) => {
        const { data: singleData } = await supabase.storage
          .from(PROOFS_BUCKET)
          .createSignedUrl(objPath, SIGNED_URL_TTL_SECONDS)
        if (singleData && singleData.signedUrl) {
          signedMap[objPath] = singleData.signedUrl
        }
      }))
    }
  } catch (err) {
    console.error('Gagal membuat signed URL bukti transfer:', err.message)
  }

  return payments.map((p, idx) => {
    const objPath = pathEntries[idx]
    if (!objPath) return p
    return {
      ...p,
      bukti_url: signedMap[objPath] || ''
    }
  })
}

module.exports = {
  PRODUCTS_BUCKET,
  PROOFS_BUCKET,
  SIGNED_URL_TTL_SECONDS,
  getFreshProducts,
  getStaleProducts,
  setCachedProducts,
  invalidateProductCache,
  extractProofObjectPath,
  signPaymentProofs
}
