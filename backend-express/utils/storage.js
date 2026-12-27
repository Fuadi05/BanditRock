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

const SIGNED_URL_BATCH_SIZE = 50
const SIGNED_URL_FALLBACK_CONCURRENCY = 5

function chunkArray(list, size) {
  if (!Array.isArray(list) || list.length === 0) return []
  const step = Math.max(1, Number(size) || 50)
  const chunks = []
  for (let i = 0; i < list.length; i += step) {
    chunks.push(list.slice(i, i + step))
  }
  return chunks
}

async function runWithConcurrency(items, concurrency, worker) {
  let nextIdx = 0
  const limit = Math.max(1, Math.min(concurrency, items.length))
  const runners = Array.from({ length: limit }, async () => {
    while (nextIdx < items.length) {
      const idx = nextIdx++
      await worker(items[idx])
    }
  })
  await Promise.all(runners)
}

/**
 * Mengubah `bukti_url` pada daftar objek pembayaran menjadi signed URL berbatas waktu
 * (khusus endpoint admin yang sudah terautentikasi).
 * - Batch dipecah per 50 path untuk mencegah kegagalan/timeout batch besar
 * - Fallback dibatasi maksimum 5 request paralel (mencegah badai Promise.all)
 * - File PDF selalu ditandatangani dengan { download: true } (Content-Disposition: attachment)
 */
async function signPaymentProofs(supabase, payments) {
  if (!Array.isArray(payments) || payments.length === 0) return payments || []

  const pathEntries = payments.map(p => extractProofObjectPath(p.bukti_url))
  const uniquePaths = [...new Set(pathEntries.filter(Boolean))]
  if (uniquePaths.length === 0) return payments

  const pdfPaths = uniquePaths.filter(p => /\.pdf$/i.test(p))
  const inlinePaths = uniquePaths.filter(p => !/\.pdf$/i.test(p))

  const signedMap = {}
  let failedCount = 0

  async function signGroup(paths, forceDownload) {
    const signOpts = forceDownload ? { download: true } : undefined
    const chunks = chunkArray(paths, SIGNED_URL_BATCH_SIZE)

    for (const chunk of chunks) {
      try {
        const { data, error } = await supabase.storage
          .from(PROOFS_BUCKET)
          .createSignedUrls(chunk, SIGNED_URL_TTL_SECONDS, signOpts)

        if (!error && Array.isArray(data)) {
          data.forEach(item => {
            if (item && item.path && item.signedUrl) {
              signedMap[item.path] = item.signedUrl
            } else {
              failedCount += 1
            }
          })
          continue
        }

        if (error) {
          console.warn('Batch createSignedUrls gagal, beralih ke fallback terbatas:', error.message)
        }
      } catch (err) {
        console.warn('Exception createSignedUrls batch, beralih ke fallback terbatas:', err.message)
      }

      // Fallback dengan concurrency terbatas agar tidak membanjiri Supabase Storage
      await runWithConcurrency(chunk, SIGNED_URL_FALLBACK_CONCURRENCY, async (objPath) => {
        try {
          const { data: singleData, error: singleErr } = await supabase.storage
            .from(PROOFS_BUCKET)
            .createSignedUrl(objPath, SIGNED_URL_TTL_SECONDS, signOpts)
          if (!singleErr && singleData && singleData.signedUrl) {
            signedMap[objPath] = singleData.signedUrl
          } else {
            failedCount += 1
          }
        } catch (_) {
          failedCount += 1
        }
      })
    }
  }

  await signGroup(inlinePaths, false)
  await signGroup(pdfPaths, true)

  if (failedCount > 0) {
    console.error(`Gagal menandatangani ${failedCount} dari ${uniquePaths.length} bukti transfer di bucket ${PROOFS_BUCKET}.`)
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
  chunkArray,
  getFreshProducts,
  getStaleProducts,
  setCachedProducts,
  invalidateProductCache,
  extractProofObjectPath,
  signPaymentProofs
}
