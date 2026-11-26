// ============================================
// middleware/auth.js
// Middleware autentikasi JWT untuk endpoint admin
// ============================================
// Cara kerja:
// 1. Cek header Authorization: "Bearer <token>"
// 2. Verifikasi token menggunakan JWT_SECRET dengan algoritma HS256 eksplisit
// 3. Validasi terhadap tabel admins (pastikan akun aktif & token_version cocok)
// 4. Jika valid -> lanjutkan ke handler berikutnya; jika tidak -> 401

const jwt = require('jsonwebtoken')
const supabase = require('../config/supabase')

async function verifyToken(req, res, next) {
  const authHeader = req.headers['authorization']

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({
      success: false,
      message: '⛔ Akses ditolak. Token tidak ditemukan di header Authorization.'
    })
  }

  const token = authHeader.slice(7).trim()
  if (!token) {
    return res.status(401).json({
      success: false,
      message: '⛔ Akses ditolak. Token kosong.'
    })
  }

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET, {
      algorithms: ['HS256']
    })

    if (!decoded || !decoded.id || typeof decoded.tv !== 'number') {
      return res.status(401).json({
        success: false,
        message: '⛔ Sesi tidak valid. Silakan login ulang.'
      })
    }

    // Verifikasi server-side agar logout & ganti password langsung mencabut token lama
    const { data: admin, error } = await supabase
      .from('admins')
      .select('id, username, token_version')
      .eq('id', decoded.id)
      .single()

    if (
      error ||
      !admin ||
      String(admin.username || '').startsWith('admin_disabled_') ||
      (admin.token_version || 1) !== decoded.tv
    ) {
      return res.status(401).json({
        success: false,
        message: '⛔ Sesi telah berakhir atau dicabut. Silakan login ulang.'
      })
    }

    req.admin = {
      id: admin.id,
      username: admin.username,
      token_version: admin.token_version || 1
    }
    next()
  } catch (err) {
    return res.status(401).json({
      success: false,
      message: '⛔ Token tidak valid atau sudah kedaluwarsa. Silakan login ulang.'
    })
  }
}

module.exports = verifyToken
