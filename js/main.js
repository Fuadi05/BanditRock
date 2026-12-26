// ============================================
// js/main.js
// Navigasi, keranjang, modal lacak pesanan, & notifikasi global (strict CSP-safe)
// ============================================

(function () {
  'use strict';

  const CART_STORAGE_KEY = 'batumerapi_cart';
  const LEGACY_CART_KEY = 'banditrock_cart';

  if (!window.PUBLIC_API_BASE) {
    const isLocal =
      window.location.protocol === 'file:' ||
      window.location.hostname === 'localhost' ||
      window.location.hostname === '127.0.0.1';
    window.PUBLIC_API_BASE = isLocal ? 'https://batumerapi.biz.id/api' : '/api';
  }

  window.escapeHtml = function (str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  };

  window.sanitizeUrl = function (url, fallback = '') {
    if (url === null || url === undefined) return fallback;
    const str = String(url).trim();
    if (!str || /[\u0000-\u001F\u007F"'<>]/.test(str)) return fallback;
    if (/^\/?images\/[a-zA-Z0-9._\-\/ ]+$/.test(str) && !str.includes('..')) {
      return str;
    }
    try {
      const parsed = new URL(str, window.location.origin);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return parsed.href;
      }
    } catch (_) {}
    return fallback;
  };

  window.formatRp = function (n) {
    return 'Rp ' + (Number(n) || 0).toLocaleString('id-ID');
  };

  // Global image fallback handler (menggantikan inline onerror agar lolos CSP script-src 'self')
  document.addEventListener('error', (e) => {
    const el = e.target;
    if (!el || el.tagName !== 'IMG') return;
    const mode = el.getAttribute('data-fallback');
    if (mode === 'hide-show-next') {
      el.style.display = 'none';
      if (el.nextElementSibling) {
        el.nextElementSibling.style.display = 'flex';
      }
    } else if (mode === 'hide') {
      el.style.display = 'none';
    }
  }, true);

  // CART LOGIC (dengan migrasi otomatis dari key lama banditrock_cart)
  function getCart() {
    try {
      let raw = localStorage.getItem(CART_STORAGE_KEY);
      if (!raw) {
        const legacy = localStorage.getItem(LEGACY_CART_KEY);
        if (legacy) {
          localStorage.setItem(CART_STORAGE_KEY, legacy);
          localStorage.removeItem(LEGACY_CART_KEY);
          raw = legacy;
        }
      }
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  }

  function saveCart(cart) {
    localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(cart));
    updateNavbarCartCount();
  }

  function addToCart(product, size, qty) {
    const cart = getCart();
    const existing = cart.find(item => item.product_id === product.id && item.size === size);
    if (existing) {
      existing.qty += qty;
    } else {
      cart.push({
        id: Date.now(),
        product_id: product.id,
        name: product.name,
        size,
        color: 'Alami',
        price: product.priceNum,
        qty,
        image: product.image
      });
    }
    saveCart(cart);
  }

  function updateCartQty(id, delta) {
    const cart = getCart();
    const item = cart.find(item => item.id === id);
    if (item) {
      item.qty = Math.max(1, item.qty + delta);
      saveCart(cart);
    }
  }

  function removeCartItem(id) {
    const cart = getCart();
    saveCart(cart.filter(item => item.id !== id));
  }

  function clearCart() {
    saveCart([]);
  }

  function getCartCount() {
    return getCart().reduce((sum, item) => sum + (Number(item.qty) || 0), 0);
  }

  function updateNavbarCartCount() {
    const badge = document.getElementById('navbar-cart-badge');
    const count = getCartCount();
    if (badge) {
      if (count > 0) {
        badge.textContent = String(count);
        badge.style.display = 'flex';
      } else {
        badge.style.display = 'none';
      }
    }
  }

  window.getCart = getCart;
  window.saveCart = saveCart;
  window.addToCart = addToCart;
  window.updateCartQty = updateCartQty;
  window.removeCartItem = removeCartItem;
  window.clearCart = clearCart;
  window.getCartCount = getCartCount;
  window.updateNavbarCartCount = updateNavbarCartCount;

  // TOPBAR LOGIC
  function setupTopbar() {
    const topbar = document.getElementById('topbar');
    if (!topbar) return;
    if (sessionStorage.getItem('hideTopbar') === 'true') {
      topbar.style.display = 'none';
    }
    const closeBtn = topbar.querySelector('.topbar-close');
    if (closeBtn) {
      closeBtn.addEventListener('click', () => {
        sessionStorage.setItem('hideTopbar', 'true');
        topbar.style.display = 'none';
      });
    }
  }

  // NAVBAR & ACCESSIBLE MOBILE DRAWER LOGIC
  function setupNavbar() {
    const katalogBtn = document.getElementById('nav-katalog-btn');
    const katalogDropdown = document.getElementById('nav-katalog-dropdown');
    if (katalogBtn && katalogDropdown) {
      katalogBtn.setAttribute('aria-expanded', 'false');
      katalogBtn.setAttribute('aria-haspopup', 'true');
      katalogBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const isHidden = katalogDropdown.style.display === 'none' || !katalogDropdown.style.display;
        katalogDropdown.style.display = isHidden ? 'block' : 'none';
        katalogBtn.setAttribute('aria-expanded', isHidden ? 'true' : 'false');
      });
      document.addEventListener('click', () => {
        katalogDropdown.style.display = 'none';
        katalogBtn.setAttribute('aria-expanded', 'false');
      });
    }

    const searchForm = document.getElementById('navbar-search-form');
    const searchInput = document.getElementById('navbar-search-input');
    if (searchForm && searchInput) {
      searchForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const val = searchInput.value.trim();
        if (val) {
          window.location.href = `/katalog?q=${encodeURIComponent(val)}`;
        }
      });
    }

    const hamburgerBtn = document.getElementById('hamburger-btn');
    const mobileMenu = document.getElementById('mobile-menu');
    const closeMenuBtn = document.getElementById('mobile-menu-close');
    const dropdownBtns = document.querySelectorAll('.mobile-dropdown-btn');

    let menuBackdrop = null;
    if (mobileMenu) {
      mobileMenu.inert = true;
      menuBackdrop = document.createElement('div');
      menuBackdrop.className = 'mobile-menu-backdrop';
      menuBackdrop.setAttribute('aria-hidden', 'true');
      document.body.appendChild(menuBackdrop);
    }

    const openMobileMenu = () => {
      if (!mobileMenu) return;
      mobileMenu.inert = false;
      mobileMenu.classList.add('open');
      if (menuBackdrop) menuBackdrop.classList.add('open');
      if (hamburgerBtn) hamburgerBtn.setAttribute('aria-expanded', 'true');
      document.body.style.overflow = 'hidden';
      if (closeMenuBtn) closeMenuBtn.focus();
    };

    const closeMobileMenu = (restoreFocus) => {
      if (!mobileMenu) return;
      const wasOpen = mobileMenu.classList.contains('open');
      mobileMenu.classList.remove('open');
      mobileMenu.inert = true;
      if (menuBackdrop) menuBackdrop.classList.remove('open');
      if (hamburgerBtn) hamburgerBtn.setAttribute('aria-expanded', 'false');
      document.body.style.overflow = '';
      if (restoreFocus && wasOpen && hamburgerBtn) {
        hamburgerBtn.focus();
      }
    };

    if (hamburgerBtn && mobileMenu) {
      hamburgerBtn.setAttribute('aria-label', 'Buka menu navigasi');
      hamburgerBtn.setAttribute('aria-expanded', 'false');
      hamburgerBtn.setAttribute('aria-controls', 'mobile-menu');
      hamburgerBtn.addEventListener('click', openMobileMenu);
    }

    if (closeMenuBtn && mobileMenu) {
      closeMenuBtn.setAttribute('aria-label', 'Tutup menu navigasi');
      closeMenuBtn.addEventListener('click', () => closeMobileMenu(true));
    }

    if (menuBackdrop) {
      menuBackdrop.addEventListener('click', () => closeMobileMenu(true));
    }

    if (mobileMenu) {
      mobileMenu.addEventListener('click', (e) => {
        const link = e.target.closest('a');
        if (link) closeMobileMenu(false);
      });
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && mobileMenu.classList.contains('open')) {
          closeMobileMenu(true);
        }
      });
      window.addEventListener('resize', () => {
        if (window.innerWidth > 900) closeMobileMenu(false);
      });
    }

    dropdownBtns.forEach(btn => {
      if (btn.dataset.bound) return;
      btn.dataset.bound = 'true';
      btn.setAttribute('aria-expanded', 'false');
      btn.addEventListener('click', function () {
        const nowOpen = this.classList.toggle('active');
        this.setAttribute('aria-expanded', nowOpen ? 'true' : 'false');
        const content = this.nextElementSibling;
        if (content) {
          content.style.display = nowOpen ? 'flex' : 'none';
        }
      });
    });
  }

  // TRACKING MODAL LOGIC (Lacak Pesanan)
  let trackTriggerEl = null;

  function openTrackModal(orderId = '') {
    const modal = document.getElementById('track-modal');
    const input = document.getElementById('track-input');
    if (!modal) return;
    trackTriggerEl = document.activeElement;
    modal.hidden = false;
    modal.style.display = 'flex';
    if (input) {
      if (orderId) {
        input.value = orderId;
        searchTrack(orderId);
      }
      input.focus();
    }
  }

  function closeTrackModal() {
    const modal = document.getElementById('track-modal');
    if (!modal) return;
    modal.style.display = 'none';
    modal.hidden = true;
    if (trackTriggerEl && typeof trackTriggerEl.focus === 'function') {
      trackTriggerEl.focus();
    }
  }

  async function searchTrack(query) {
    const resultsContainer = document.getElementById('track-results');
    if (!resultsContainer) return;
    const cleanId = String(query || '').trim().replace(/^#/, '');

    if (!cleanId) {
      resultsContainer.innerHTML = '<div style="text-align:center; padding:20px; color:#dc2626">Masukkan nomor ID pesanan Anda.</div>';
      return;
    }

    resultsContainer.innerHTML = '<div style="text-align:center; padding:30px; color:#475569">Mencari data pesanan...</div>';

    try {
      const res = await fetch(`${window.PUBLIC_API_BASE}/order/track/${encodeURIComponent(cleanId)}`);
      const json = await res.json();

      if (!res.ok || !json.success || !json.data) {
        resultsContainer.innerHTML = `<div style="text-align:center; padding:20px; color:#dc2626">${window.escapeHtml(json.message || 'Pesanan tidak ditemukan. Periksa kembali nomor order Anda.')}</div>`;
        return;
      }

      const order = json.data;
      const dateFormatted = new Date(order.created_at).toLocaleDateString('id-ID', {
        day: 'numeric',
        month: 'short',
        year: 'numeric'
      });
      const currentStatus = order.status;
      const isCanceled = currentStatus === 'cancelled';

      const timeline = [
        {
          title: 'Pesanan Dibuat',
          time: dateFormatted,
          desc: 'Pesanan telah dicatat di sistem.',
          completed: true,
          icon: 'check'
        },
        {
          title: 'Verifikasi Pembayaran',
          time: ['waiting_verification', 'paid', 'processing', 'shipped', 'completed'].includes(currentStatus) ? 'Selesai' : '-',
          desc: 'Bukti pembayaran diperiksa oleh admin.',
          completed: ['waiting_verification', 'paid', 'processing', 'shipped', 'completed'].includes(currentStatus),
          active: currentStatus === 'waiting_verification',
          icon: 'clock'
        },
        {
          title: 'Disetujui (Lunas)',
          time: ['paid', 'processing', 'shipped', 'completed'].includes(currentStatus) ? 'Terverifikasi' : '-',
          desc: 'Pembayaran terkonfirmasi lunas.',
          completed: ['paid', 'processing', 'shipped', 'completed'].includes(currentStatus),
          active: currentStatus === 'paid',
          icon: 'check-circle'
        },
        {
          title: 'Pesanan Diproses',
          time: ['processing', 'shipped', 'completed'].includes(currentStatus) ? 'Diproses' : '-',
          desc: isCanceled ? 'Pesanan dibatalkan.' : 'Tim pengrajin sedang menyiapkan pesanan Anda.',
          completed: ['processing', 'shipped', 'completed'].includes(currentStatus),
          active: currentStatus === 'processing',
          icon: 'box'
        },
        {
          title: 'Dalam Pengiriman',
          time: ['shipped', 'completed'].includes(currentStatus) ? 'Dikirim' : '-',
          desc: isCanceled ? 'Pesanan dibatalkan.' : (['shipped', 'completed'].includes(currentStatus) ? 'Pesanan dalam pengiriman ke lokasi tujuan.' : 'Menunggu pengiriman.'),
          completed: ['shipped', 'completed'].includes(currentStatus),
          active: currentStatus === 'shipped',
          icon: 'truck'
        },
        {
          title: 'Pesanan Selesai',
          time: currentStatus === 'completed' ? 'Selesai' : '-',
          desc: isCanceled ? 'Pesanan telah dibatalkan.' : (currentStatus === 'completed' ? 'Pesanan telah diterima. Transaksi selesai!' : 'Menunggu konfirmasi selesai.'),
          completed: currentStatus === 'completed',
          active: currentStatus === 'completed',
          isCanceled: isCanceled,
          icon: isCanceled ? 'x' : 'flag'
        }
      ];

      const statusLabels = {
        pending: 'Menunggu Pembayaran',
        pending_payment: 'Menunggu Pembayaran',
        waiting_verification: 'Verifikasi Pembayaran',
        paid: 'Pesanan Disetujui (Lunas)',
        processing: 'Pesanan Diproses',
        shipped: 'Dalam Pengiriman',
        completed: 'Pesanan Selesai',
        cancelled: 'Pesanan Dibatalkan'
      };

      const timelineHtml = `
        <div style="position:relative; padding-left:8px; margin-top:20px;">
          <div style="position:absolute; top:12px; bottom:20px; left:22px; width:2px; background:#e2e8f0; z-index:1;"></div>
          ${timeline.map(step => {
            const stepCanceled = step.isCanceled;
            const iconColor = stepCanceled ? '#dc2626' : (step.completed || step.active ? '#047857' : '#64748b');
            const bgColor = stepCanceled ? '#fff' : (step.completed || step.active ? '#047857' : '#fff');
            const txtColor = bgColor === '#fff' ? iconColor : '#fff';
            const icon = step.icon || 'circle';
            return `
              <div style="display:flex; gap:20px; margin-bottom:24px; position:relative; z-index:2; align-items:flex-start;">
                <div style="width:30px; height:30px; border-radius:50%; background:${bgColor}; border:2px solid ${iconColor}; color:${txtColor}; display:flex; align-items:center; justify-content:center; flex-shrink:0;">
                  <i data-lucide="${icon}" style="width:16px; height:16px;"></i>
                </div>
                <div style="${stepCanceled ? 'opacity:0.85;' : ''}">
                  <div style="font-size:14px; font-weight:700; color:${stepCanceled ? '#dc2626' : (step.completed || step.active ? '#047857' : '#1e293b')}; margin-bottom:2px;">${step.title}</div>
                  <div style="font-size:12px; color:#475569; margin-bottom:4px;">${step.time}</div>
                  <div style="font-size:13px; color:#334155;">${step.desc}</div>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      `;

      const productsHtml = (order.order_items && order.order_items.length > 0) ? order.order_items.map(item => {
        const prodName = window.escapeHtml(item.products ? item.products.nama : 'Produk');
        const prodImg = window.escapeHtml(window.sanitizeUrl(item.products && item.products.image_url, 'images/cat-alat-dapur.webp'));
        const ukuranBadge = item.ukuran ? ` &bull; Ukuran: ${window.escapeHtml(item.ukuran)}` : '';
        return `
          <div style="display:flex; gap:12px; margin-bottom:12px; align-items:center;">
            <img src="${prodImg}" alt="${prodName}" width="48" height="48" loading="lazy" style="width:48px; height:48px; border-radius:8px; object-fit:cover; background:#f1f5f9; border:1px solid #e2e8f0;">
            <div style="flex:1;">
              <div style="font-size:13px; font-weight:700; color:#1e293b;">${prodName}</div>
              <div style="font-size:12px; color:#475569;">x${Number(item.qty) || 1} Unit${ukuranBadge}</div>
            </div>
            <div style="font-size:13px; font-weight:800; color:#047857;">${window.formatRp((item.harga_disepakati || 0) * (Number(item.qty) || 1))}</div>
          </div>
        `;
      }).join('') : '<div style="font-size:13px; color:#475569;">Tidak ada rincian produk</div>';

      const addressParts = [order.alamat_lengkap, order.kabupaten, order.provinsi].filter(Boolean);
      const fullAddressHtml = (order.has_address !== false && addressParts.length > 0)
        ? `${window.escapeHtml(addressParts.join(', '))} <span style="font-size:11px; color:#475569;">(disamarkan demi privasi)</span>`
        : '<span style="color:#92400e; font-style:italic;">Belum dilengkapi (akan dilengkapi saat konfirmasi pembayaran)</span>';

      const confirmBtnHtml = (currentStatus === 'pending_payment' || currentStatus === 'pending')
        ? `<a href="/konfirmasi?order_id=${encodeURIComponent(order.id)}" class="btn-primary" style="display:block; text-align:center; padding:12px; border-radius:10px; font-size:13px; text-decoration:none; margin-top:14px;">Konfirmasi Pembayaran Sekarang &rarr;</a>`
        : '';

      resultsContainer.innerHTML = `
        <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap:24px; text-align:left; background:#e2e8f0; padding:24px; border-radius:16px; margin-top:20px;">
          <div style="background:#fff; border-radius:12px; padding:24px; box-shadow:0 4px 6px -1px rgba(0,0,0,0.05);">
            <div style="display:flex; justify-content:space-between; align-items:flex-start; padding-bottom:16px; border-bottom:1px solid #e2e8f0; flex-wrap:wrap; gap:8px;">
              <div style="display:flex; gap:14px; align-items:center;">
                <div style="width:46px; height:46px; border-radius:10px; background:#ecfdf5; display:flex; align-items:center; justify-content:center; flex-shrink:0;">
                  <i data-lucide="truck" style="width:24px; height:24px; color:#047857;"></i>
                </div>
                <div>
                  <div style="font-size:11px; color:#475569; font-weight:600; margin-bottom:2px;">Status Saat Ini</div>
                  <div style="font-size:18px; font-weight:800; color:${isCanceled ? '#dc2626' : '#047857'};">${window.escapeHtml(statusLabels[order.status] || order.status)}</div>
                </div>
              </div>
              <div style="text-align:right;">
                <div style="font-size:13px; font-weight:800; color:#1e293b;">Order ID: ${window.escapeHtml(order.id)}</div>
              </div>
            </div>
            ${timelineHtml}
          </div>

          <div style="display:flex; flex-direction:column; gap:16px;">
            <div style="background:#fff; border-radius:12px; padding:20px; box-shadow:0 4px 6px -1px rgba(0,0,0,0.05);">
              <div style="display:flex; gap:10px; align-items:center; margin-bottom:16px;">
                <i data-lucide="user" style="width:18px; height:18px; color:#047857;"></i>
                <div style="font-size:14px; font-weight:800; color:#047857;">Detail Pemesan</div>
              </div>
              <div style="font-size:11px; font-weight:800; color:#475569; text-transform:uppercase; margin-bottom:4px; letter-spacing:0.5px;">Nama Lengkap</div>
              <div style="font-size:13px; color:#1e293b; margin-bottom:12px; font-weight:500;">${window.escapeHtml(order.nama_pembeli)}</div>
              <div style="font-size:11px; font-weight:800; color:#475569; text-transform:uppercase; margin-bottom:4px; letter-spacing:0.5px;">Tanggal Pesanan</div>
              <div style="font-size:13px; color:#1e293b; margin-bottom:12px; font-weight:500;">${dateFormatted}</div>
              <div style="font-size:11px; font-weight:800; color:#475569; text-transform:uppercase; margin-bottom:4px; letter-spacing:0.5px;">Alamat Pengiriman</div>
              <div style="font-size:12.5px; color:#334155; line-height:1.5; font-weight:500;">${fullAddressHtml}</div>
            </div>

            <div style="background:#fff; border-radius:12px; padding:20px; box-shadow:0 4px 6px -1px rgba(0,0,0,0.05);">
              <div style="display:flex; gap:10px; align-items:center; margin-bottom:16px;">
                <i data-lucide="package" style="width:18px; height:18px; color:#047857;"></i>
                <div style="font-size:14px; font-weight:800; color:#047857;">Rincian Produk</div>
              </div>
              <div>${productsHtml}</div>
              <hr style="border:none; border-top:1px dashed #cbd5e1; margin:16px 0;">
              <div style="display:flex; justify-content:space-between; align-items:center;">
                <div style="font-size:13px; font-weight:600; color:#475569;">Total Pembayaran</div>
                <div style="font-size:16px; font-weight:800; color:#047857;">${window.formatRp(order.total_tagihan)}</div>
              </div>
              ${confirmBtnHtml}
            </div>
          </div>
        </div>
      `;
      if (window.lucide) window.lucide.createIcons({ root: resultsContainer });
    } catch (err) {
      console.error('Error tracking order:', err);
      resultsContainer.innerHTML = '<div style="text-align:center; padding:20px; color:#dc2626">Gagal menghubungkan ke server untuk melacak pesanan.</div>';
    }
  }

  window.openTrackModal = openTrackModal;
  window.closeTrackModal = closeTrackModal;
  window.searchTrack = searchTrack;

  // GLOBAL TOAST SYSTEM (hidden saat tidak aktif agar tidak mencemari accessibility tree)
  let globalToastTimeout = null;
  let globalToastHideTimer = null;

  window.showGlobalToast = function (title, desc, type = 'success', showCartLink = false) {
    const toast = document.getElementById('global-toast');
    if (!toast) return;

    if (globalToastHideTimer) {
      clearTimeout(globalToastHideTimer);
      globalToastHideTimer = null;
    }

    document.getElementById('global-toast-title').textContent = String(title || '').toUpperCase();
    document.getElementById('global-toast-desc').textContent = desc || '';
    const linkEl = document.getElementById('global-toast-link');
    linkEl.style.display = showCartLink ? 'inline-flex' : 'none';

    const iconEl = document.getElementById('global-toast-icon');
    const iconBg = document.getElementById('global-toast-icon-bg');

    if (type === 'error') {
      toast.style.background = 'linear-gradient(135deg, #b91c1c, #dc2626)';
      toast.style.boxShadow = '0 12px 32px rgba(185, 28, 28, 0.35)';
      toast.style.color = '#ffffff';
      if (iconBg) iconBg.style.background = 'rgba(255,255,255,0.22)';
      if (iconEl) iconEl.setAttribute('data-lucide', 'alert-circle');
      linkEl.style.color = '#b91c1c';
    } else if (type === 'warning') {
      toast.style.background = 'var(--grad-yellow)';
      toast.style.boxShadow = '0 12px 32px rgba(255, 191, 0, 0.35)';
      toast.style.color = 'var(--gray-dark)';
      if (iconBg) iconBg.style.background = 'rgba(0,0,0,0.1)';
      if (iconEl) iconEl.setAttribute('data-lucide', 'alert-triangle');
      linkEl.style.color = 'var(--gray-dark)';
    } else {
      toast.style.background = 'var(--grad-primary)';
      toast.style.boxShadow = '0 12px 32px rgba(4, 120, 87, 0.35)';
      toast.style.color = '#ffffff';
      if (iconBg) iconBg.style.background = 'rgba(255,255,255,0.22)';
      if (iconEl) iconEl.setAttribute('data-lucide', 'check-circle');
      linkEl.style.color = 'var(--green-dark)';
    }

    if (window.lucide) window.lucide.createIcons({ root: toast });

    toast.hidden = false;
    requestAnimationFrame(() => {
      toast.style.top = '24px';
      toast.style.opacity = '1';
      toast.style.pointerEvents = 'auto';
    });

    if (globalToastTimeout) clearTimeout(globalToastTimeout);
    globalToastTimeout = setTimeout(() => {
      window.hideGlobalToast();
    }, 4500);
  };

  window.hideGlobalToast = function () {
    const toast = document.getElementById('global-toast');
    if (!toast) return;
    toast.style.top = '-100px';
    toast.style.opacity = '0';
    toast.style.pointerEvents = 'none';
    if (globalToastHideTimer) clearTimeout(globalToastHideTimer);
    globalToastHideTimer = setTimeout(() => {
      toast.hidden = true;
    }, 350);
  };

  function injectGlobalOverlays() {
    const modalHtml = `
      <div id="track-modal" role="dialog" aria-modal="true" aria-labelledby="track-modal-title" hidden style="display:none; position:fixed; inset:0; z-index:1100; background:rgba(0,0,0,0.6); backdrop-filter:blur(5px); align-items:center; justify-content:center; padding:20px;">
        <div style="background:#fff; border-radius:16px; width:100%; max-width:860px; max-height:90vh; overflow-y:auto; box-shadow:0 20px 25px -5px rgba(0,0,0,0.15);">
          <div style="display:flex; align-items:center; justify-content:space-between; padding:14px 20px; border-bottom:1px solid #e2e8f0; position:sticky; top:0; background:#fff; z-index:10;">
            <h2 id="track-modal-title" style="font-family:'Poppins', sans-serif; font-size:18px; font-weight:800; text-transform:uppercase; margin:0">Lacak Pesanan</h2>
            <button type="button" id="track-modal-close" class="bm-modal-close" aria-label="Tutup lacak pesanan">
              <i data-lucide="x" style="width:20px; height:20px;"></i>
            </button>
          </div>
          <div style="padding:24px;">
            <form id="track-modal-form" style="display:flex; gap:8px; background:#f8fafc; padding:6px; border-radius:10px; border:1px solid #cbd5e1; margin-bottom:24px;">
              <label for="track-input" class="visually-hidden">Nomor ID Pesanan</label>
              <input id="track-input" type="text" placeholder="Masukkan ID Pesanan (BMA-...)" style="flex:1; border:none; background:transparent; padding-left:12px; font-size:14px; min-height:44px;">
              <button type="submit" class="btn-primary" style="padding:10px 20px; font-size:13px; min-height:44px;">Cari</button>
            </form>
            <div id="track-results" aria-live="polite"></div>
          </div>
        </div>
      </div>
    `;
    document.body.insertAdjacentHTML('beforeend', modalHtml);

    const trackModal = document.getElementById('track-modal');
    const trackClose = document.getElementById('track-modal-close');
    const trackForm = document.getElementById('track-modal-form');
    if (trackClose) trackClose.addEventListener('click', closeTrackModal);
    if (trackModal) {
      trackModal.addEventListener('click', (e) => {
        if (e.target === trackModal) closeTrackModal();
      });
    }
    if (trackForm) {
      trackForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const input = document.getElementById('track-input');
        searchTrack(input ? input.value : '');
      });
    }
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && trackModal && !trackModal.hidden) {
        closeTrackModal();
      }
    });

    const toastHtml = `
      <div id="global-toast" role="status" aria-live="polite" hidden style="position: fixed; top: -100px; left: 50%; transform: translateX(-50%); background: var(--grad-primary); border: 1px solid rgba(255,255,255,0.3); box-shadow: 0 12px 32px rgba(4,120,87,0.35); border-radius: var(--radius-md); padding: 14px 18px; display: flex; align-items: center; gap: 14px; z-index: 9999; transition: all 0.35s ease; opacity: 0; pointer-events: none; min-width: 320px; max-width: 92%; color: var(--white);">
        <div id="global-toast-icon-bg" style="display: flex; align-items: center; justify-content: center; background: rgba(255,255,255,0.22); border-radius: 50%; width: 40px; height: 40px; flex-shrink: 0;">
          <i id="global-toast-icon" data-lucide="check-circle" style="width: 20px; height: 20px;"></i>
        </div>
        <div style="flex: 1;">
          <div id="global-toast-title" style="font-weight: 800; font-size: 14px; margin-bottom: 2px;"></div>
          <div id="global-toast-desc" style="font-size: 12px; opacity: 0.95; line-height: 1.4;"></div>
        </div>
        <div id="global-toast-actions" style="display: flex; align-items: center; gap: 10px;">
          <a id="global-toast-link" href="/keranjang" class="toast-link-btn" style="display:none;">Lihat Keranjang</a>
          <button type="button" id="global-toast-close" class="toast-close-btn" aria-label="Tutup notifikasi">
            <i data-lucide="x" style="width: 18px; height: 18px;"></i>
          </button>
        </div>
      </div>
    `;
    document.body.insertAdjacentHTML('beforeend', toastHtml);
    const toastCloseBtn = document.getElementById('global-toast-close');
    if (toastCloseBtn) toastCloseBtn.addEventListener('click', window.hideGlobalToast);
  }

  document.addEventListener('DOMContentLoaded', () => {
    injectGlobalOverlays();
    updateNavbarCartCount();
    setupNavbar();
    setupTopbar();
    if (window.lucide) window.lucide.createIcons();
  });
})();
