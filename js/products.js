// ============================================
// js/products.js
// Mengambil data katalog dari Backend API secara aman & tangguh
// ============================================

(function () {
  'use strict';

  const isLocal =
    window.location.protocol === 'file:' ||
    window.location.hostname === 'localhost' ||
    window.location.hostname === '127.0.0.1';

  window.PUBLIC_API_BASE = isLocal ? 'https://batumerapi.biz.id/api' : '/api';
  window.products = [];
  window.productsLoaded = false;
  window.productsError = null;

  // Data kategori statis dengan aset WebP teroptimasi (tanpa duplikasi gambar produk)
  window.categories = [
    { id: 'alat-dapur', name: 'Alat Dapur', image: 'images/cat-alat-dapur.webp' },
    { id: 'interior', name: 'Interior', image: 'images/cat-interior.webp' },
    { id: 'eksterior', name: 'Eksterior', image: 'images/cat-eksterior.webp' },
    { id: 'ornamen-dinding', name: 'Ornamen Dinding', image: 'images/cat-ornamen-dinding.webp' }
  ];

  window.allCategories = [];

  function formatRupiah(number) {
    return new Intl.NumberFormat('id-ID', {
      style: 'currency',
      currency: 'IDR',
      minimumFractionDigits: 0
    }).format(Number(number) || 0);
  }

  function normalizeStockStatus(raw) {
    if (raw === false) return 'habis';
    if (typeof raw === 'string') {
      const val = raw.trim().toLowerCase();
      if (val === 'custom' || val === 'preorder' || val === 'pre-order') return 'custom';
      if (val === 'habis' || val === 'out_of_stock' || val === 'kosong') return 'habis';
      if (val === 'ready' || val === 'tersedia') return 'ready';
    }
    return 'ready';
  }

  window.getStockBadgeMeta = function (status) {
    const normalized = normalizeStockStatus(status);
    if (normalized === 'custom') {
      return { code: 'custom', label: 'Pre-Order', className: 'stock-badge stock-badge--preorder' };
    }
    if (normalized === 'habis') {
      return { code: 'habis', label: 'Stok Habis', className: 'stock-badge stock-badge--habis' };
    }
    return { code: 'ready', label: 'Ready Stock', className: 'stock-badge stock-badge--ready' };
  };

  function mapProduct(p) {
    return {
      id: p.id,
      name: p.nama,
      category: p.kategori,
      image: p.image_url || 'images/cat-alat-dapur.webp',
      image2: p.image_url_2 || null,
      image3: p.image_url_3 || null,
      image4: p.image_url_4 || null,
      price: formatRupiah(p.harga_min),
      priceNum: Number(p.harga_min) || 0,
      desc: p.deskripsi || '',
      desc_short: p.deskripsi_singkat || p.deskripsi || '',
      ukuran: p.ukuran || '',
      status_stok: normalizeStockStatus(p.status_stok),
      sold_count: Number(p.sold_count) || 0,
      created_at: p.created_at || null
    };
  }

  window.fetchProducts = async function (forceRefresh) {
    if (!forceRefresh && window.productsLoaded && window.products.length > 0 && !window.productsError) {
      return { ok: true, data: window.products };
    }
    window.productsError = null;
    try {
      const res = await fetch(`${window.PUBLIC_API_BASE}/produk`, {
        headers: { 'Accept': 'application/json' }
      });
      if (!res.ok) {
        throw new Error(`Server mengembalikan status ${res.status}`);
      }
      const json = await res.json();
      if (!json.success || !Array.isArray(json.data)) {
        throw new Error(json.message || 'Format respons katalog tidak valid');
      }

      window.products = json.data.map(mapProduct);
      window.allCategories = [...new Set(window.products.map(p => p.category).filter(Boolean))];
      window.productsLoaded = true;
      return { ok: true, data: window.products };
    } catch (error) {
      console.error('Gagal mengambil data produk dari server:', error);
      window.productsError = error.message || 'Gagal terhubung ke server katalog.';
      return { ok: false, error: window.productsError };
    }
  };

  window.fetchProductById = async function (id) {
    if (!id) return { ok: false, notFound: true };
    const cached = (window.products || []).find(p => p.id === id);
    if (cached) return { ok: true, data: cached };

    try {
      const res = await fetch(`${window.PUBLIC_API_BASE}/produk/${encodeURIComponent(id)}`, {
        headers: { 'Accept': 'application/json' }
      });
      if (res.status === 404) {
        return { ok: false, notFound: true };
      }
      if (!res.ok) {
        throw new Error(`Server mengembalikan status ${res.status}`);
      }
      const json = await res.json();
      if (!json.success || !json.data) {
        return { ok: false, notFound: true };
      }
      return { ok: true, data: mapProduct(json.data) };
    } catch (error) {
      console.error('Gagal mengambil detail produk:', error);
      return { ok: false, error: error.message || 'Gagal terhubung ke server.' };
    }
  };

  window.renderProductSkeletons = function (container, count) {
    if (!container) return;
    const n = count || 4;
    container.classList.add('product-grid--loading');
    let html = '';
    for (let i = 0; i < n; i++) {
      html += `
        <div class="skeleton-card" aria-hidden="true">
          <div class="skeleton-thumb"></div>
          <div class="skeleton-body">
            <div class="skeleton-line skeleton-line--sm"></div>
            <div class="skeleton-line"></div>
            <div class="skeleton-line skeleton-line--md"></div>
          </div>
        </div>
      `;
    }
    container.innerHTML = html;
  };

  window.renderProductsError = function (container, onRetry) {
    if (!container) return;
    container.classList.remove('product-grid--loading');
    container.innerHTML = `
      <div class="api-error-box" role="alert">
        <div style="font-size:15px; font-weight:700; color:var(--text-primary);">Katalog produk sedang tidak dapat dimuat</div>
        <p>Koneksi ke server katalog mengalami gangguan sementara. Silakan coba muat ulang beberapa saat lagi.</p>
        <button type="button" class="btn-primary js-retry-products">
          <i data-lucide="refresh-cw" style="width:16px; height:16px;"></i> Coba Lagi
        </button>
      </div>
    `;
    const btn = container.querySelector('.js-retry-products');
    if (btn && typeof onRetry === 'function') {
      btn.addEventListener('click', onRetry);
    }
    if (window.lucide) window.lucide.createIcons({ root: container });
  };

  // Shared Product Card Renderer (Single Source of Truth, CSP-safe)
  window.createProductCard = function (p) {
    const esc = window.escapeHtml || ((s) => String(s || ''));
    const safeImg = typeof window.sanitizeUrl === 'function'
      ? window.sanitizeUrl(p.image, 'images/cat-alat-dapur.webp')
      : (p.image || 'images/cat-alat-dapur.webp');
    const uArr = p.ukuran ? p.ukuran.split(',').map(s => s.trim()).filter(Boolean) : [];
    const sizeLabels = uArr.length > 0
      ? uArr.map(u => u === 'Kecil' ? 'S' : u === 'Sedang' ? 'M' : u === 'Besar' ? 'L' : u === 'Ekstra Besar' ? 'XL' : u)
      : ['S', 'M', 'L', 'XL'];
    const sizesHtml = sizeLabels.map(s =>
      `<span style="font-size:10px; font-weight:700; padding:2px 7px; border-radius:4px; background:var(--gray-light); color:var(--gray-dark); border:1px solid var(--gray-mid);">${esc(s)}</span>`
    ).join('');
    const badge = window.getStockBadgeMeta(p.status_stok);

    return `
      <a href="/detail?id=${encodeURIComponent(p.id)}" class="product-card">
        <div class="product-card-img">
          <img src="${esc(safeImg)}" alt="${esc(p.name)}" width="400" height="400" loading="lazy" decoding="async" data-fallback="hide-show-next">
          <div class="product-img-ph" style="display:none;"><i data-lucide="image" style="width:32px;height:32px;color:var(--gray-mid);"></i></div>
        </div>
        <div class="product-card-body">
          <div style="display:flex; align-items:center; justify-content:space-between; gap:6px; margin-bottom:4px; flex-wrap:wrap;">
            <span class="product-category" style="margin-bottom:0;">${esc(p.category)}</span>
            <span class="${badge.className}">${esc(badge.label)}</span>
          </div>
          <h3 class="product-card-name" style="font-size:clamp(12px,1.2vw,15px);">${esc(p.name)}</h3>
          <div class="price-row">
            <span class="product-price" style="color:var(--green-dark);">${esc(p.price)}</span>
          </div>
          <div style="display:flex; flex-wrap:wrap; gap:4px; margin-top:8px;">${sizesHtml}</div>
        </div>
      </a>
    `;
  };
})();
