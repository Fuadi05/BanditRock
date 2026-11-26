// admin.js — Production Ready
// Auth guard menggunakan JWT token, bukan localStorage flag

const API_BASE = 'https://batumerapi.biz.id/api';

function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
window.escapeHtml = escapeHtml;

function sanitizeUrl(url, fallback = '') {
  if (url === null || url === undefined) return fallback;
  const str = String(url).trim();
  if (!str || /[\u0000-\u001F\u007F"'<>]/.test(str)) return fallback;
  try {
    const parsed = new URL(str, window.location.origin);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.href;
    }
  } catch (_) {}
  return fallback;
}
window.sanitizeUrl = sanitizeUrl;

function getToken() {
  return localStorage.getItem('banditrock_token');
}

function authHeaders() {
  return {
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${getToken()}`
  };
}

async function logoutAdmin(e) {
  if (e) e.preventDefault();
  const token = getToken();
  if (token) {
    try {
      await fetch(`${API_BASE}/admin/logout`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        keepalive: true
      });
    } catch (_) {}
  }
  localStorage.removeItem('banditrock_token');
  sessionStorage.removeItem('banditrock_token');
  window.location.href = 'login.html';
}

function handleApiAuthError(res, json) {
  if (res.status === 401 || (json && json.message && (json.message.includes('Token') || json.message.includes('token') || json.message.includes('Sesi')))) {
    console.warn('Session expired or token invalid. Redirecting to login...');
    localStorage.removeItem('banditrock_token');
    sessionStorage.removeItem('banditrock_token');
    window.location.href = 'login.html';
    return true;
  }
  return false;
}

document.addEventListener('DOMContentLoaded', () => {
  // Check login via token (mendukung clean URL /login maupun /login.html)
  const token = getToken();
  const currentPage = (window.location.pathname.split('/').pop() || 'index.html').toLowerCase();
  const isLoginPage = currentPage === 'login.html' || currentPage === 'login';

  if (!token && !isLoginPage) {
    window.location.href = 'login.html';
    return;
  } else if (token && isLoginPage) {
    window.location.href = 'index.html';
    return;
  }

  // Handle logout
  const logoutBtn = document.getElementById('btn-logout');
  if (logoutBtn) {
    logoutBtn.addEventListener('click', (e) => {
      logoutAdmin(e);
    });
  }

  // Initialize Lucide icons
  if (window.lucide) {
    lucide.createIcons();
  }

  // Handle Topbar Avatar click & load
  loadTopbarAvatar();

  // Handle Notifikasi Dropdown & Real-time Fetch
  setupAdminNotifications();

  // Handle Sidebar Dropdown
  const dropdowns = document.querySelectorAll('.has-dropdown');
  dropdowns.forEach(dropdown => {
    dropdown.addEventListener('click', (e) => {
      e.preventDefault();
      dropdown.classList.toggle('open');
      const submenu = dropdown.nextElementSibling;
      if (submenu && submenu.classList.contains('submenu')) {
        submenu.classList.toggle('open');
      }
    });
  });

  // Sidebar responsif (off-canvas untuk tablet & mobile)
  setupAdminSidebarToggle();
});

function setupAdminSidebarToggle() {
  const sidebar = document.querySelector('.sidebar');
  const topbar = document.querySelector('.topbar');
  if (!sidebar || !topbar || document.getElementById('admin-menu-btn')) return;

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.id = 'admin-menu-btn';
  btn.className = 'admin-menu-btn';
  btn.setAttribute('aria-label', 'Buka menu');
  btn.setAttribute('aria-expanded', 'false');
  btn.innerHTML = '<i data-lucide="menu" style="width:20px; height:20px;"></i>';
  topbar.insertBefore(btn, topbar.firstChild);

  const backdrop = document.createElement('div');
  backdrop.className = 'admin-sidebar-backdrop';
  document.body.appendChild(backdrop);

  const open = () => {
    sidebar.classList.add('open');
    backdrop.classList.add('open');
    btn.setAttribute('aria-expanded', 'true');
  };
  const close = () => {
    sidebar.classList.remove('open');
    backdrop.classList.remove('open');
    btn.setAttribute('aria-expanded', 'false');
  };

  btn.addEventListener('click', () => (sidebar.classList.contains('open') ? close() : open()));
  backdrop.addEventListener('click', close);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  window.addEventListener('resize', () => { if (window.innerWidth > 1024) close(); });
  // Tutup sidebar setelah memilih menu (kecuali tombol dropdown/submenu induk)
  sidebar.addEventListener('click', (e) => {
    const link = e.target.closest('a');
    if (link && !link.classList.contains('has-dropdown')) close();
  });

  if (window.lucide) lucide.createIcons();
}

async function loadTopbarAvatar() {
  const topbarAvatar = document.querySelector('.avatar');
  if (!topbarAvatar) return;

  topbarAvatar.style.cursor = 'pointer';
  topbarAvatar.title = 'Pengaturan Profil Admin';
  topbarAvatar.onclick = (e) => {
    e.preventDefault();
    window.location.href = 'profil.html';
  };

  try {
    const res = await fetch(`${API_BASE}/admin/profile`, {
      headers: authHeaders()
    });
    const json = await res.json();
    if (handleApiAuthError(res, json)) return;
    if (json.success && json.data) {
      const safeAvatar = sanitizeUrl(json.data.avatar_url, '');
      if (safeAvatar) {
        topbarAvatar.innerHTML = `<img src="${escapeHtml(safeAvatar)}" style="width:100%; height:100%; border-radius:50%; object-fit:cover;">`;
        topbarAvatar.style.background = 'transparent';
      } else {
        topbarAvatar.textContent = (json.data.username || 'A').charAt(0).toUpperCase();
      }
    }
  } catch (err) {
    console.error('Error loading topbar avatar:', err);
  }
}

async function setupAdminNotifications() {
  const topbarRight = document.querySelector('.topbar-right');
  const notifBtn = document.querySelector('.notif-btn');
  if (!topbarRight || !notifBtn) return;

  topbarRight.style.position = 'relative';
  let notifDropdown = document.getElementById('global-notif-dropdown');
  if (!notifDropdown) {
    notifDropdown = document.createElement('div');
    notifDropdown.id = 'global-notif-dropdown';
    notifDropdown.style.cssText = 'display:none; position:absolute; top:120%; right:0; background:white; width:300px; border-radius:12px; box-shadow:0 10px 25px rgba(0,0,0,0.15); border:1px solid #e2e8f0; z-index:999; padding:16px;';
    topbarRight.appendChild(notifDropdown);

    notifBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const isHidden = notifDropdown.style.display === 'none';
      notifDropdown.style.display = isHidden ? 'block' : 'none';
    });

    document.addEventListener('click', (e) => {
      if (!notifDropdown.contains(e.target) && !notifBtn.contains(e.target)) {
        notifDropdown.style.display = 'none';
      }
    });
  }

  try {
    const res = await fetch(`${API_BASE}/admin/dashboard`, {
      headers: authHeaders()
    });
    const json = await res.json();
    if (handleApiAuthError(res, json)) return;
    if (!json.success || !json.data) return;

    const newOrders = json.data.filter(o => o.status === 'waiting_verification' || o.status === 'pending_payment' || o.status === 'pending');
    const badgeCount = newOrders.length;

    const badges = document.querySelectorAll('.notif-badge');
    badges.forEach(b => {
      if (badgeCount > 0) {
        b.textContent = badgeCount;
        b.style.display = 'flex';
      } else {
        b.textContent = '0';
        b.style.display = 'none';
      }
    });

    if (badgeCount === 0) {
      notifDropdown.innerHTML = `
        <div style="font-weight:700; font-size:14px; border-bottom:1px solid #e2e8f0; padding-bottom:10px; margin-bottom:10px; color:#1e293b; display:flex; justify-content:space-between; align-items:center;">
          <span>Notifikasi</span>
          <span style="font-size:11px; background:#f1f5f9; padding:2px 8px; border-radius:10px; color:#64748b;">0 Baru</span>
        </div>
        <div style="text-align:center; color:#94a3b8; font-size:13px; padding:20px 0;">
          <i data-lucide="bell-off" style="width:32px; height:32px; margin-bottom:8px; opacity:0.5;"></i>
          <div>Belum ada notifikasi baru</div>
        </div>
      `;
    } else {
      let itemsHtml = newOrders.slice(0, 5).map(o => {
        const dateStr = new Date(o.created_at).toLocaleDateString('id-ID', { day: '2-digit', month: 'short' });
        const label = o.status === 'waiting_verification' ? '💡 Perlu Verifikasi Transfer' : '🕒 Pesanan Menunggu Pembayaran';
        const isCustom = String(o.id || '').startsWith('BMA-K-');
        const targetHref = isCustom ? 'penjualan-kustom.html' : 'penjualan.html';
        return `
          <a href="${targetHref}" style="display:flex; gap:10px; align-items:flex-start; padding:10px; border-radius:8px; background:#F8FAFC; margin-bottom:8px; text-decoration:none; transition:background 0.2s; border:1px solid #E2E8F0;">
            <div style="width:32px; height:32px; border-radius:50%; background:#FEF3C7; color:#D97706; display:flex; align-items:center; justify-content:center; flex-shrink:0;">
              <i data-lucide="shopping-bag" style="width:16px; height:16px;"></i>
            </div>
            <div style="flex:1;">
              <div style="font-size:12px; font-weight:700; color:#1E293B; display:flex; justify-content:space-between;">
                <span>${escapeHtml(o.id)}</span>
                <span style="font-size:10px; color:#94A3B8;">${escapeHtml(dateStr)}</span>
              </div>
              <div style="font-size:11px; color:#475569; margin-top:2px;">${escapeHtml(o.nama_pembeli)}</div>
              <div style="font-size:10px; font-weight:700; color:#D97706; margin-top:2px;">${label}</div>
            </div>
          </a>
        `;
      }).join('');

      notifDropdown.innerHTML = `
        <div style="font-weight:700; font-size:14px; border-bottom:1px solid #e2e8f0; padding-bottom:10px; margin-bottom:10px; color:#1e293b; display:flex; justify-content:space-between; align-items:center;">
          <span>Notifikasi Pesanan</span>
          <span style="font-size:11px; background:#EF4444; color:white; padding:2px 8px; border-radius:10px; font-weight:700;">${badgeCount} Baru</span>
        </div>
        <div style="max-height:260px; overflow-y:auto;">${itemsHtml}</div>
        <a href="penjualan.html" style="display:block; text-align:center; font-size:12px; font-weight:700; color:#7C3AED; text-decoration:none; margin-top:10px; padding-top:8px; border-top:1px solid #E2E8F0;">Lihat Semua Penjualan →</a>
      `;
    }
    if (window.lucide) window.lucide.createIcons();
  } catch (err) {
    console.error('Error fetching admin notifications:', err);
  }
}
window.updateNotificationBadges = setupAdminNotifications;

// Helper for formatting currency
function formatRpAdmin(number) {
  return new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', minimumFractionDigits: 0 }).format(number || 0);
}
