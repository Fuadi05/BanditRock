// ============================================
// js/pages.js
// Logika terpisah per halaman publik (100% CSP script-src 'self', tanpa inline script)
// ============================================

(function () {
  'use strict';

  function getWibTodayIso() {
    try {
      return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Jakarta',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
      }).format(new Date());
    } catch (_) {
      const d = new Date();
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      return `${y}-${m}-${day}`;
    }
  }

  // ─────────────────────────────────────────────
  // 1. HOME PAGE (index.html)
  // ─────────────────────────────────────────────
  function initHomePage() {
    const trackForm = document.getElementById('lacak-form-home');
    if (trackForm) {
      trackForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const input = document.getElementById('lacak-input-home');
        if (input && typeof window.openTrackModal === 'function') {
          window.openTrackModal(input.value.trim());
        }
      });
    }

    const newGrid = document.getElementById('new-products-grid');
    const bestGrid = document.getElementById('bestseller-grid');
    const heroImg = document.getElementById('hero-slider-img');
    const prefersReducedMotion =
      window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let heroTimer = null;

    function startHeroRotation(items) {
      if (!heroImg || prefersReducedMotion || !Array.isArray(items) || items.length < 2) return;
      const slides = ['images/hero-utama.webp'].concat(
        items
          .map(p => window.sanitizeUrl(p.image, ''))
          .filter(Boolean)
      );
      if (slides.length < 2) return;

      let idx = 0;
      const swapNext = () => {
        if (document.hidden) return;
        idx = (idx + 1) % slides.length;
        const nextSrc = slides[idx];
        const preloader = new Image();
        preloader.onload = () => {
          if (document.hidden) return;
          heroImg.style.opacity = '0.25';
          setTimeout(() => {
            heroImg.src = nextSrc;
            heroImg.style.opacity = '1';
          }, 260);
        };
        preloader.src = nextSrc;
      };

      const startTimer = () => {
        if (heroTimer) clearInterval(heroTimer);
        heroTimer = setInterval(swapNext, 4500);
      };

      startTimer();
      document.addEventListener('visibilitychange', () => {
        if (document.hidden && heroTimer) {
          clearInterval(heroTimer);
          heroTimer = null;
        } else if (!document.hidden && !heroTimer) {
          startTimer();
        }
      });
    }

    async function loadHomeProducts(force) {
      if (newGrid) window.renderProductSkeletons(newGrid, 4);
      if (bestGrid) window.renderProductSkeletons(bestGrid, 4);

      const result = await window.fetchProducts(Boolean(force));
      if (!result.ok) {
        const retry = () => loadHomeProducts(true);
        window.renderProductsError(newGrid, retry);
        window.renderProductsError(bestGrid, retry);
        return;
      }

      const list = window.products || [];
      if (newGrid) newGrid.classList.remove('product-grid--loading');
      if (bestGrid) bestGrid.classList.remove('product-grid--loading');

      if (list.length === 0) {
        const emptyHtml = '<div class="api-error-box"><p style="margin:0;">Belum ada produk aktif di katalog saat ini.</p></div>';
        if (newGrid) newGrid.innerHTML = emptyHtml;
        if (bestGrid) bestGrid.innerHTML = emptyHtml;
        return;
      }

      // Produk Baru: urutkan berdasarkan created_at terbaru (maks 4)
      const newest = [...list]
        .sort((a, b) => (b.created_at ? new Date(b.created_at).getTime() : 0) - (a.created_at ? new Date(a.created_at).getTime() : 0))
        .slice(0, 4);

      // Terlaris: urutkan berdasarkan sold_count tertinggi dari transaksi lunas (maks 4)
      const bestSellers = [...list]
        .sort((a, b) => (b.sold_count - a.sold_count) || (b.priceNum - a.priceNum))
        .slice(0, 4);

      if (newGrid) newGrid.innerHTML = newest.map(window.createProductCard).join('');
      if (bestGrid) bestGrid.innerHTML = bestSellers.map(window.createProductCard).join('');
      if (window.lucide) window.lucide.createIcons();

      startHeroRotation(newest);
    }

    loadHomeProducts(false);
  }

  // ─────────────────────────────────────────────
  // 2. CATALOG PAGE (katalog.html)
  // ─────────────────────────────────────────────
  function initCatalogPage() {
    const PER_PAGE = 9;
    const MIN_PRICE = 1000;
    const MAX_PRICE = 1000000000;
    const VALID_SORTS = ['Terpopuler', 'Harga Terendah', 'Harga Tertinggi', 'Terbaru'];

    let allProds = [];
    let state = {
      q: '',
      kategori: '',
      priceMin: MIN_PRICE,
      priceMax: MAX_PRICE,
      sortBy: 'Terpopuler',
      page: 1
    };

    const rMin = document.getElementById('range-price-min');
    const rMax = document.getElementById('range-price-max');
    const iMin = document.getElementById('input-price-min');
    const iMax = document.getElementById('input-price-max');
    const lMin = document.getElementById('price-min-display');
    const lMax = document.getElementById('price-max-display');
    const sortSelect = document.getElementById('sort-select');
    const grid = document.getElementById('catalog-grid');
    const noProd = document.getElementById('no-products-msg');
    const sidebarCats = document.getElementById('sidebar-categories');
    const activeFilters = document.getElementById('active-filters-container');
    const pagCont = document.getElementById('pagination-container');

    function parseURL() {
      const urlParams = new URLSearchParams(window.location.search);
      state.q = urlParams.get('q') || '';
      state.kategori = urlParams.get('kategori') || '';
      state.page = parseInt(urlParams.get('page'), 10) || 1;

      const pMin = parseInt(urlParams.get('pmin'), 10);
      const pMax = parseInt(urlParams.get('pmax'), 10);
      state.priceMin = Number.isFinite(pMin) && pMin >= MIN_PRICE ? pMin : MIN_PRICE;
      state.priceMax = Number.isFinite(pMax) && pMax <= MAX_PRICE ? pMax : MAX_PRICE;

      const rawSort = urlParams.get('sort') || 'Terpopuler';
      state.sortBy = VALID_SORTS.includes(rawSort) ? rawSort : 'Terpopuler';
    }

    function updateURL() {
      const params = new URLSearchParams();
      if (state.q) params.set('q', state.q);
      if (state.kategori) params.set('kategori', state.kategori);
      if (state.priceMin > MIN_PRICE) params.set('pmin', String(state.priceMin));
      if (state.priceMax < MAX_PRICE) params.set('pmax', String(state.priceMax));
      if (state.sortBy !== 'Terpopuler') params.set('sort', state.sortBy);
      if (state.page > 1) params.set('page', String(state.page));

      const basePath = '/katalog';
      const newUrl = basePath + (params.toString() ? '?' + params.toString() : '');
      try {
        window.history.pushState({}, '', newUrl);
      } catch (_) {}
      renderAll();
    }

    function formatRpShort(n) {
      const num = Number(n) || 0;
      if (num >= 1000000000) return `Rp ${(num / 1000000000).toFixed(1).replace('.0', '')} Miliar`;
      if (num >= 1000000) return `Rp ${(num / 1000000).toFixed(1).replace('.0', '')} Jt`;
      return `Rp ${(num / 1000).toFixed(0)}.000`;
    }

    function updateRangeVisuals() {
      if (!rMin || !rMax) return;
      const minPct = ((rMin.value - rMin.min) / (rMin.max - rMin.min)) * 100;
      const maxPct = ((rMax.value - rMax.min) / (rMax.max - rMax.min)) * 100;
      rMin.style.background = `linear-gradient(to right, var(--green-dark) ${minPct}%, var(--gray-mid) ${minPct}%)`;
      rMax.style.background = `linear-gradient(to right, var(--green-dark) ${maxPct}%, var(--gray-mid) ${maxPct}%)`;
      if (iMin) iMin.value = rMin.value;
      if (iMax) iMax.value = rMax.value;
      if (lMin) lMin.textContent = formatRpShort(rMin.value);
      if (lMax) lMax.textContent = formatRpShort(rMax.value);
    }

    function resetAllFilters() {
      state = {
        q: '',
        kategori: '',
        priceMin: MIN_PRICE,
        priceMax: MAX_PRICE,
        sortBy: 'Terpopuler',
        page: 1
      };
      updateURL();
    }

    function renderAll() {
      if (sortSelect) sortSelect.value = state.sortBy;
      if (rMin) rMin.value = String(state.priceMin);
      if (rMax) rMax.value = String(state.priceMax);
      updateRangeVisuals();

      const titleEl = document.getElementById('catalog-title');
      const bcEl = document.getElementById('breadcrumb-current');
      if (titleEl) titleEl.textContent = state.kategori || (state.q ? `Hasil: "${state.q}"` : 'Semua Produk');
      if (bcEl) bcEl.textContent = state.kategori || 'Katalog';

      if (sidebarCats) {
        const catsHtml = (window.categories || []).map(c => c.name).map(cat => {
          const isActive = state.kategori === cat;
          const count = allProds.filter(p => p.category === cat).length;
          return `
            <button type="button" class="sidebar-filter-item" data-category="${window.escapeHtml(cat)}" aria-pressed="${isActive ? 'true' : 'false'}" style="width:100%; text-align:left; color:${isActive ? 'var(--green-dark)' : 'inherit'}; font-weight:${isActive ? 700 : 400}; background:${isActive ? 'rgba(4,120,87,.08)' : 'transparent'}; border-radius:${isActive ? '6px' : '0'}; padding:10px 6px;">
              <span>${window.escapeHtml(cat)}</span>
              <span style="display:flex; align-items:center; gap:6px;">
                <span style="font-size:11px; color:var(--gray-text); background:var(--gray-light); border-radius:10px; padding:1px 7px;">${count}</span>
                <i data-lucide="${isActive ? 'check' : 'chevron-right'}" style="width:12px; height:12px;"></i>
              </span>
            </button>
          `;
        }).join('');
        sidebarCats.innerHTML = catsHtml;
      }

      let filtered = [...allProds];
      if (state.kategori) filtered = filtered.filter(p => p.category === state.kategori);
      filtered = filtered.filter(p => p.priceNum >= state.priceMin && p.priceNum <= state.priceMax);
      if (state.q) {
        const terms = state.q.toLowerCase().split(/\s+/).filter(Boolean);
        filtered = filtered.filter(p => {
          const text = `${p.name} ${p.category || ''}`.toLowerCase();
          return terms.every(t => text.includes(t));
        });
      }

      if (state.sortBy === 'Harga Terendah') {
        filtered.sort((a, b) => a.priceNum - b.priceNum);
      } else if (state.sortBy === 'Harga Tertinggi') {
        filtered.sort((a, b) => b.priceNum - a.priceNum);
      } else if (state.sortBy === 'Terbaru') {
        filtered.sort((a, b) => (b.created_at ? new Date(b.created_at).getTime() : 0) - (a.created_at ? new Date(a.created_at).getTime() : 0));
      } else {
        // Terpopuler: berdasarkan jumlah terjual asli (sold_count)
        filtered.sort((a, b) => (b.sold_count - a.sold_count) || (b.priceNum - a.priceNum));
      }

      const totalPages = Math.max(1, Math.ceil(filtered.length / PER_PAGE));
      if (state.page > totalPages) state.page = 1;
      const paginated = filtered.slice((state.page - 1) * PER_PAGE, state.page * PER_PAGE);

      const metaEl = document.getElementById('catalog-meta-info');
      if (metaEl) {
        metaEl.textContent = filtered.length === 0
          ? 'Tidak ada produk'
          : `Menampilkan ${(state.page - 1) * PER_PAGE + 1}\u2013${Math.min(state.page * PER_PAGE, filtered.length)} dari ${filtered.length} Produk`;
      }

      if (grid) grid.classList.remove('product-grid--loading');
      if (paginated.length > 0) {
        if (grid) {
          grid.style.display = 'grid';
          grid.innerHTML = paginated.map(window.createProductCard).join('');
        }
        if (noProd) noProd.style.display = 'none';
      } else {
        if (grid) grid.style.display = 'none';
        if (noProd) noProd.style.display = 'block';
      }

      const hasActive = Boolean(state.kategori || state.q || state.priceMin > MIN_PRICE || state.priceMax < MAX_PRICE);
      const resetBtn = document.getElementById('btn-reset-filter');
      if (resetBtn) resetBtn.style.display = hasActive ? 'block' : 'none';

      if (activeFilters) {
        let tagsHtml = '';
        if (state.kategori) {
          tagsHtml += `<span style="display:inline-flex; align-items:center; gap:6px; background:var(--green-dark); color:var(--white); border-radius:99px; padding:4px 12px; font-size:12px; font-weight:600;">${window.escapeHtml(state.kategori)} <button type="button" data-clear="kategori" aria-label="Hapus filter kategori" style="color:var(--white); background:none; border:none; cursor:pointer; display:inline-flex; align-items:center;"><i data-lucide="x" style="width:14px; height:14px;"></i></button></span>`;
        }
        if (state.q) {
          tagsHtml += `<span style="display:inline-flex; align-items:center; gap:6px; background:var(--grad-primary); color:var(--white); border-radius:99px; padding:4px 12px; font-size:12px; font-weight:600;"><i data-lucide="search" style="width:13px; height:13px;"></i> ${window.escapeHtml(state.q)} <button type="button" data-clear="q" aria-label="Hapus pencarian" style="color:var(--white); background:none; border:none; cursor:pointer; display:inline-flex; align-items:center;"><i data-lucide="x" style="width:14px; height:14px;"></i></button></span>`;
        }
        if (state.priceMin > MIN_PRICE || state.priceMax < MAX_PRICE) {
          tagsHtml += `<span style="display:inline-flex; align-items:center; gap:6px; background:var(--gray-dark); color:var(--white); border-radius:99px; padding:4px 12px; font-size:12px; font-weight:600;">${formatRpShort(state.priceMin)} \u2013 ${formatRpShort(state.priceMax)} <button type="button" data-clear="price" aria-label="Hapus filter harga" style="color:var(--white); background:none; border:none; cursor:pointer; display:inline-flex; align-items:center;"><i data-lucide="x" style="width:14px; height:14px;"></i></button></span>`;
        }
        activeFilters.innerHTML = tagsHtml;
      }

      if (pagCont) {
        if (totalPages > 1) {
          pagCont.style.display = 'flex';
          let pagHtml = `<button type="button" class="page-btn nav-btn" data-page="${state.page - 1}" ${state.page === 1 ? 'disabled' : ''}><i data-lucide="chevron-left" style="width:16px; height:16px;"></i> Sebelumnya</button>`;
          for (let i = 1; i <= totalPages; i++) {
            pagHtml += `<button type="button" class="page-btn ${state.page === i ? 'active' : ''}" data-page="${i}" aria-current="${state.page === i ? 'page' : 'false'}">${i}</button>`;
          }
          pagHtml += `<button type="button" class="page-btn nav-btn" data-page="${state.page + 1}" ${state.page === totalPages ? 'disabled' : ''}>Berikutnya <i data-lucide="chevron-right" style="width:16px; height:16px;"></i></button>`;
          pagCont.innerHTML = pagHtml;
        } else {
          pagCont.style.display = 'none';
        }
      }

      if (window.lucide) window.lucide.createIcons();
    }

    if (sidebarCats) {
      sidebarCats.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-category]');
        if (!btn) return;
        const cat = btn.dataset.category;
        state.kategori = state.kategori === cat ? '' : cat;
        state.page = 1;
        updateURL();
      });
    }

    if (activeFilters) {
      activeFilters.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-clear]');
        if (!btn) return;
        const kind = btn.dataset.clear;
        if (kind === 'kategori') state.kategori = '';
        if (kind === 'q') state.q = '';
        if (kind === 'price') {
          state.priceMin = MIN_PRICE;
          state.priceMax = MAX_PRICE;
        }
        state.page = 1;
        updateURL();
      });
    }

    if (pagCont) {
      pagCont.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-page]');
        if (!btn || btn.disabled) return;
        const p = parseInt(btn.dataset.page, 10);
        if (Number.isFinite(p) && p >= 1) {
          state.page = p;
          updateURL();
          window.scrollTo(0, 0);
        }
      });
    }

    if (rMin && rMax) {
      rMin.addEventListener('input', () => {
        if (Number(rMin.value) > Number(rMax.value) - 1000) rMin.value = String(Number(rMax.value) - 1000);
        updateRangeVisuals();
      });
      rMax.addEventListener('input', () => {
        if (Number(rMax.value) < Number(rMin.value) + 1000) rMax.value = String(Number(rMin.value) + 1000);
        updateRangeVisuals();
      });
    }
    if (iMin && rMin && rMax) {
      iMin.addEventListener('change', (e) => {
        let v = Number(e.target.value);
        if (!Number.isFinite(v) || v < MIN_PRICE) v = MIN_PRICE;
        if (v > Number(rMax.value) - 1000) v = Number(rMax.value) - 1000;
        rMin.value = String(v);
        updateRangeVisuals();
      });
    }
    if (iMax && rMin && rMax) {
      iMax.addEventListener('change', (e) => {
        let v = Number(e.target.value);
        if (!Number.isFinite(v) || v > MAX_PRICE) v = MAX_PRICE;
        if (v < Number(rMin.value) + 1000) v = Number(rMin.value) + 1000;
        rMax.value = String(v);
        updateRangeVisuals();
      });
    }

    if (sortSelect) {
      sortSelect.addEventListener('change', (e) => {
        state.sortBy = e.target.value;
        state.page = 1;
        updateURL();
      });
    }

    const applyBtn = document.getElementById('btn-apply-filter');
    if (applyBtn) {
      applyBtn.addEventListener('click', () => {
        state.priceMin = parseInt(iMin ? iMin.value : MIN_PRICE, 10) || MIN_PRICE;
        state.priceMax = parseInt(iMax ? iMax.value : MAX_PRICE, 10) || MAX_PRICE;
        state.page = 1;
        updateURL();
      });
    }

    const resetBtn = document.getElementById('btn-reset-filter');
    if (resetBtn) resetBtn.addEventListener('click', resetAllFilters);

    const emptyResetBtn = document.getElementById('btn-reset-all-empty');
    if (emptyResetBtn) emptyResetBtn.addEventListener('click', resetAllFilters);

    async function loadCatalog(force) {
      parseURL();
      if (grid) {
        grid.style.display = 'grid';
        window.renderProductSkeletons(grid, 6);
      }
      const res = await window.fetchProducts(Boolean(force));
      if (!res.ok) {
        if (noProd) noProd.style.display = 'none';
        window.renderProductsError(grid, () => loadCatalog(true));
        return;
      }
      allProds = window.products || [];
      renderAll();

      const sidebarEl = document.querySelector('.sidebar');
      const sidebarHead = document.querySelector('.sidebar-head');
      if (sidebarEl && sidebarHead && !sidebarHead.dataset.bound) {
        sidebarHead.dataset.bound = 'true';
        const mq = window.matchMedia('(max-width: 768px)');
        const hasActiveFilter = Boolean(state.kategori || state.q || state.priceMin > MIN_PRICE || state.priceMax < MAX_PRICE);
        if (mq.matches && !hasActiveFilter) sidebarEl.classList.add('collapsed');
        const toggleSidebar = () => {
          if (mq.matches) {
            const collapsed = sidebarEl.classList.toggle('collapsed');
            sidebarHead.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
          }
        };
        sidebarHead.addEventListener('click', toggleSidebar);
        mq.addEventListener('change', (ev) => {
          if (!ev.matches) {
            sidebarEl.classList.remove('collapsed');
            sidebarHead.setAttribute('aria-expanded', 'true');
          }
        });
      }
    }

    loadCatalog(false);
  }

  // ─────────────────────────────────────────────
  // 3. PRODUCT DETAIL PAGE (detail.html)
  // ─────────────────────────────────────────────
  function initDetailPage() {
    let currentProduct = null;
    let activeSize = 'Satu Ukuran';
    let qty = 1;
    let sizes = ['Satu Ukuran'];
    let galleryImages = [];

    const prodContainer = document.getElementById('product-container');
    const errContainer = document.getElementById('error-container');
    const relatedSection = document.getElementById('related-section');
    const thumbsEl = document.getElementById('gallery-thumbs');
    const sizeContainer = document.getElementById('size-options');
    const qtyValEl = document.getElementById('qty-val');
    const btnQtyMinus = document.getElementById('btn-qty-minus');
    const btnQtyPlus = document.getElementById('btn-qty-plus');
    const btnAtc = document.getElementById('btn-add-to-cart');

    function updateSeoForProduct(p) {
      document.title = `${p.name} - Batu Merapi`;
      const descContent = (p.desc_short || p.desc || `Kerajinan batu alam ${p.name} dari Batu Merapi Magelang.`)
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 155);
      const metaDesc = document.querySelector('meta[name="description"]');
      if (metaDesc) metaDesc.setAttribute('content', descContent);

      const canonical = document.querySelector('link[rel="canonical"]');
      const pageUrl = `https://batumerapi.biz.id/detail?id=${encodeURIComponent(p.id)}`;
      if (canonical) canonical.setAttribute('href', pageUrl);

      const availabilityMap = {
        ready: 'https://schema.org/InStock',
        custom: 'https://schema.org/PreOrder',
        habis: 'https://schema.org/OutOfStock'
      };
      const ld = {
        '@context': 'https://schema.org',
        '@type': 'Product',
        name: p.name,
        category: p.category,
        description: descContent,
        image: galleryImages.map(u => new URL(u, 'https://batumerapi.biz.id/').href),
        brand: {
          '@type': 'Brand',
          name: 'Batu Merapi'
        },
        offers: {
          '@type': 'Offer',
          url: pageUrl,
          priceCurrency: 'IDR',
          price: String(p.priceNum),
          availability: availabilityMap[p.status_stok] || 'https://schema.org/InStock'
        }
      };

      let ldScript = document.getElementById('product-jsonld');
      if (!ldScript) {
        ldScript = document.createElement('script');
        ldScript.id = 'product-jsonld';
        ldScript.type = 'application/ld+json';
        document.head.appendChild(ldScript);
      }
      ldScript.textContent = JSON.stringify(ld);
    }

    function renderSizes() {
      if (!sizeContainer) return;
      sizeContainer.innerHTML = sizes.map((s, idx) => `
        <button type="button" data-size-idx="${idx}" aria-pressed="${activeSize === s ? 'true' : 'false'}" class="size-btn ${activeSize === s ? 'active' : ''}">
          ${window.escapeHtml(s)}
        </button>
      `).join('');
    }

    function renderProduct(p) {
      currentProduct = p;
      const bcCat = document.getElementById('bc-cat');
      if (bcCat) {
        bcCat.href = `/katalog?kategori=${encodeURIComponent(p.category)}`;
        bcCat.textContent = p.category;
      }
      const bcName = document.getElementById('bc-name');
      if (bcName) bcName.textContent = p.name;

      const nameEl = document.getElementById('prod-name');
      if (nameEl) nameEl.textContent = p.name;
      const priceEl = document.getElementById('prod-price');
      if (priceEl) priceEl.textContent = p.price;

      const stockEl = document.getElementById('prod-stock-badge');
      const badge = window.getStockBadgeMeta(p.status_stok);
      if (stockEl) {
        stockEl.className = badge.className;
        stockEl.textContent = badge.label;
      }

      if (btnAtc) {
        if (badge.code === 'habis') {
          btnAtc.disabled = true;
          btnAtc.textContent = 'Stok Habis';
          btnAtc.style.opacity = '0.6';
          btnAtc.style.cursor = 'not-allowed';
        } else {
          btnAtc.disabled = false;
          btnAtc.textContent = badge.code === 'custom' ? 'Pesan Pre-Order (Keranjang)' : 'Masukkan Keranjang';
        }
      }

      const shortDesc = document.getElementById('prod-desc-short');
      if (shortDesc) {
        shortDesc.textContent = p.desc_short || (p.desc ? p.desc.substring(0, 120) + '...' : '');
      }

      const formattedDesc = window.escapeHtml(p.desc || '').replace(/\n/g, '<br>');
      const fullDesc = document.getElementById('prod-desc-full');
      if (fullDesc) fullDesc.innerHTML = formattedDesc;

      const descWrapper = document.getElementById('desc-wrapper');
      const readMoreBtn = document.getElementById('read-more-btn');
      const descGradient = document.getElementById('desc-gradient');
      if (descWrapper && fullDesc && readMoreBtn) {
        requestAnimationFrame(() => {
          if (fullDesc.scrollHeight > 160) {
            readMoreBtn.style.display = 'inline-block';
            if (descGradient) descGradient.style.display = 'block';
            readMoreBtn.onclick = () => {
              const collapsed = descWrapper.style.maxHeight === '160px' || !descWrapper.style.maxHeight;
              if (collapsed) {
                descWrapper.style.maxHeight = (fullDesc.scrollHeight + 50) + 'px';
                if (descGradient) descGradient.style.display = 'none';
                readMoreBtn.textContent = 'Sembunyikan';
                readMoreBtn.setAttribute('aria-expanded', 'true');
              } else {
                descWrapper.style.maxHeight = '160px';
                if (descGradient) descGradient.style.display = 'block';
                readMoreBtn.textContent = 'Baca Selengkapnya';
                readMoreBtn.setAttribute('aria-expanded', 'false');
              }
            };
          } else {
            readMoreBtn.style.display = 'none';
            if (descGradient) descGradient.style.display = 'none';
            descWrapper.style.maxHeight = 'none';
          }
        });
      }

      sizes = p.ukuran ? p.ukuran.split(',').map(s => s.trim()).filter(Boolean) : ['Satu Ukuran'];
      if (sizes.length === 0) sizes = ['Satu Ukuran'];
      activeSize = sizes[0];
      renderSizes();

      galleryImages = [p.image, p.image2, p.image3, p.image4]
        .map(u => window.sanitizeUrl(u, ''))
        .filter(Boolean);
      if (galleryImages.length === 0) galleryImages.push('images/cat-alat-dapur.webp');

      if (thumbsEl) {
        thumbsEl.innerHTML = galleryImages.map((imgUrl, i) => `
          <button type="button" class="gallery-thumb ${i === 0 ? 'active' : ''}" data-img-idx="${i}" aria-label="Lihat foto ${i + 1}" aria-current="${i === 0 ? 'true' : 'false'}" style="padding:0;">
            <img src="${window.escapeHtml(imgUrl)}" alt="${window.escapeHtml(p.name)} tampak ${i + 1}" width="76" height="76" loading="lazy" decoding="async" data-fallback="hide">
          </button>
        `).join('');
      }

      const mainWrap = document.getElementById('gallery-main');
      if (mainWrap) {
        mainWrap.innerHTML = `
          <img id="main-img-display" src="${window.escapeHtml(galleryImages[0])}" alt="${window.escapeHtml(p.name)}" width="640" height="640" fetchpriority="high" decoding="async" style="width:100%; height:100%; object-fit:cover; border-radius:12px;" data-fallback="hide">
        `;
      }

      updateSeoForProduct(p);
    }

    if (thumbsEl) {
      thumbsEl.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-img-idx]');
        if (!btn) return;
        const idx = Number(btn.dataset.imgIdx);
        thumbsEl.querySelectorAll('.gallery-thumb').forEach(t => {
          t.classList.remove('active');
          t.setAttribute('aria-current', 'false');
        });
        btn.classList.add('active');
        btn.setAttribute('aria-current', 'true');
        const mainImg = document.getElementById('main-img-display');
        if (mainImg && galleryImages[idx]) mainImg.src = galleryImages[idx];
      });
    }

    if (sizeContainer) {
      sizeContainer.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-size-idx]');
        if (!btn) return;
        const idx = Number(btn.dataset.sizeIdx);
        if (sizes[idx] !== undefined) {
          activeSize = sizes[idx];
          renderSizes();
        }
      });
    }

    if (btnQtyMinus) {
      btnQtyMinus.addEventListener('click', () => {
        qty = Math.max(1, qty - 1);
        if (qtyValEl) qtyValEl.textContent = String(qty);
      });
    }
    if (btnQtyPlus) {
      btnQtyPlus.addEventListener('click', () => {
        qty += 1;
        if (qtyValEl) qtyValEl.textContent = String(qty);
      });
    }
    if (btnAtc) {
      btnAtc.addEventListener('click', () => {
        if (!currentProduct || currentProduct.status_stok === 'habis') return;
        window.addToCart(currentProduct, activeSize, qty);
        if (window.showGlobalToast) {
          window.showGlobalToast(
            'BERHASIL DITAMBAHKAN!',
            `${currentProduct.name} (${activeSize}) telah dimasukkan ke keranjang.`,
            'success',
            true
          );
        }
      });
    }

    async function loadDetail() {
      const urlParams = new URLSearchParams(window.location.search);
      const id = urlParams.get('id');

      if (id) {
        // Ambil 1 produk langsung via /api/produk/:id (cepat & skalabel), lalu muat produk terkait paralel
        const singleRes = await window.fetchProductById(id);
        if (singleRes.ok && singleRes.data) {
          if (prodContainer) prodContainer.style.display = 'block';
          if (errContainer) errContainer.style.display = 'none';
          renderProduct(singleRes.data);
          if (window.lucide) window.lucide.createIcons();

          const allRes = await window.fetchProducts(false);
          if (allRes.ok && relatedSection) {
            const related = (window.products || [])
              .filter(p => p.category === singleRes.data.category && p.id !== singleRes.data.id)
              .slice(0, 4);
            const relGrid = document.getElementById('related-grid');
            if (related.length > 0 && relGrid) {
              relatedSection.style.display = 'block';
              relGrid.innerHTML = related.map(window.createProductCard).join('');
              if (window.lucide) window.lucide.createIcons({ root: relatedSection });
            }
          }
          return;
        }
        if (singleRes.error && errContainer) {
          errContainer.style.display = 'block';
          window.renderProductsError(errContainer, loadDetail);
          return;
        }
      } else {
        const allRes = await window.fetchProducts(false);
        if (allRes.ok && window.products.length > 0) {
          if (prodContainer) prodContainer.style.display = 'block';
          if (errContainer) errContainer.style.display = 'none';
          renderProduct(window.products[0]);
          if (window.lucide) window.lucide.createIcons();
          return;
        }
      }

      if (prodContainer) prodContainer.style.display = 'none';
      if (relatedSection) relatedSection.style.display = 'none';
      if (errContainer) errContainer.style.display = 'block';
    }

    loadDetail();
  }

  // ─────────────────────────────────────────────
  // 4. CART & CHECKOUT PAGE (keranjang.html)
  // ─────────────────────────────────────────────
  function initCartPage() {
    const itemsContainer = document.getElementById('cart-items-container');
    const summaryContainer = document.getElementById('order-summary-container');
    const actionsBottom = document.getElementById('cart-actions-bottom');
    const shippingForm = document.getElementById('shipping-form');
    const phoneInput = document.getElementById('form-phone');
    const checkoutModal = document.getElementById('checkout-modal');
    const confirmWaModal = document.getElementById('confirm-wa-modal');
    let isSubmittingOrder = false;

    if (phoneInput) {
      phoneInput.addEventListener('invalid', () => {
        phoneInput.setCustomValidity(
          phoneInput.validity.valueMissing
            ? 'Nomor telepon tidak boleh kosong'
            : 'Harus diisi dengan angka'
        );
      });
      phoneInput.addEventListener('input', () => {
        phoneInput.setCustomValidity('');
      });
    }

    function openCheckout() {
      if (!checkoutModal) return;
      checkoutModal.style.display = 'flex';
      document.getElementById('checkout-step-1').style.display = 'block';
      document.getElementById('checkout-step-2').style.display = 'none';
      const step3 = document.getElementById('checkout-step-3');
      if (step3) step3.style.display = 'none';
      document.getElementById('checkout-box').style.maxWidth = '540px';
      const firstField = document.getElementById('form-name');
      if (firstField) firstField.focus();
    }

    function closeCheckout() {
      if (checkoutModal) checkoutModal.style.display = 'none';
    }

    function renderCart() {
      const cart = window.getCart();
      if (!itemsContainer || !summaryContainer) return;

      if (cart.length === 0) {
        itemsContainer.innerHTML = `
          <div style="padding: 48px; text-align: center; color: var(--gray-text);">
            <i data-lucide="shopping-cart" style="width:52px; height:52px; color:var(--gray-mid); margin: 0 auto 14px; display:block;"></i>
            <p style="font-size: 16px; font-weight: 600; margin-bottom: 6px; color: var(--text-primary);">Keranjang Anda Kosong</p>
            <p style="font-size: 13px; margin-bottom: 20px;">Yuk mulai belanja kerajinan batu pilihan Anda!</p>
            <a href="/katalog" class="btn-primary" style="display: inline-flex; background: var(--grad-primary);">Belanja Sekarang <i data-lucide="arrow-right" style="width: 1em; height: 1em; display: inline-block; vertical-align: middle;"></i></a>
          </div>
        `;
        summaryContainer.innerHTML = '<p style="font-size: 13px; color: var(--gray-text); text-align: center; padding: 20px 0;">Belum ada produk di keranjang</p>';
        if (actionsBottom) actionsBottom.style.display = 'none';
        if (window.lucide) window.lucide.createIcons();
        return;
      }

      let itemsHtml = '';
      let subtotal = 0;
      let totalQty = 0;

      cart.forEach(item => {
        subtotal += item.price * item.qty;
        totalQty += item.qty;
        itemsHtml += `
          <div class="cart-item" style="border-bottom: 1px solid var(--gray-mid);">
            <div class="cart-item-img">
              <img src="${window.escapeHtml(window.sanitizeUrl(item.image, 'images/cat-alat-dapur.webp'))}" alt="${window.escapeHtml(item.name)}" width="88" height="88" loading="lazy" data-fallback="hide">
            </div>
            <div class="cart-item-info">
              <div class="cart-item-name" style="color: var(--text-primary);">${window.escapeHtml(item.name)}</div>
              <div class="cart-item-meta">Ukuran: <strong>${window.escapeHtml(item.size)}</strong></div>
              <div class="cart-item-meta">Warna/Tipe: <strong>${window.escapeHtml(item.color)}</strong></div>
              <div class="cart-item-price" style="color: var(--green-dark);">${window.formatRp(item.price)}</div>
            </div>
            <div class="cart-item-right">
              <button type="button" data-cart-action="remove" data-item-id="${Number(item.id)}" aria-label="Hapus ${window.escapeHtml(item.name)} dari keranjang" style="color: var(--red); cursor: pointer; background:none; border:none; min-width:44px; min-height:44px; display:inline-flex; align-items:center; justify-content:center;">
                <i data-lucide="trash-2" style="width:18px; height:18px;"></i>
              </button>
              <div class="cart-qty-ctrl" style="border: 1.5px solid var(--gray-mid); border-radius: 8px; display:flex; align-items:center;">
                <button type="button" data-cart-action="dec" data-item-id="${Number(item.id)}" aria-label="Kurangi jumlah ${window.escapeHtml(item.name)}" style="background: none; border: none; cursor: pointer; min-width:36px; min-height:36px; display: inline-flex; align-items: center; justify-content:center;"><i data-lucide="minus" style="width: 14px; height: 14px;"></i></button>
                <span style="font-weight: 700; width:28px; text-align:center;">${Number(item.qty)}</span>
                <button type="button" data-cart-action="inc" data-item-id="${Number(item.id)}" aria-label="Tambah jumlah ${window.escapeHtml(item.name)}" style="background: none; border: none; cursor: pointer; min-width:36px; min-height:36px; font-size:16px; font-weight:700;">+</button>
              </div>
              <div style="font-size: 13px; font-weight: 700; color: var(--green-dark);">
                ${window.formatRp(item.price * item.qty)}
              </div>
            </div>
          </div>
        `;
      });

      itemsContainer.innerHTML = itemsHtml;
      if (actionsBottom) actionsBottom.style.display = 'flex';
      const totalItemsEl = document.getElementById('cart-total-items');
      if (totalItemsEl) totalItemsEl.textContent = `${totalQty} item dalam keranjang`;

      summaryContainer.innerHTML = `
        <div style="display: flex; justify-content: space-between; padding: 8px 0; font-size: 13px;">
          <span>Subtotal</span>
          <span style="font-weight: 600;">${window.formatRp(subtotal)}</span>
        </div>
        <div style="display: flex; justify-content: space-between; border-top: 1px solid var(--gray-mid); padding: 16px 0 8px; font-size: 18px; font-weight: 800; color: var(--green-dark);">
          <span>Total Tagihan</span>
          <span>${window.formatRp(subtotal)}</span>
        </div>
        <button type="button" id="btn-open-checkout" style="width: 100%; background: var(--grad-primary); color: var(--white); padding: 14px; border-radius: 8px; font-weight: 800; font-size: 14px; border: none; cursor: pointer; display: flex; align-items: center; justify-content: center; gap: 8px; margin-top:16px; min-height:48px;">
          Checkout Sekarang
          <i data-lucide="arrow-right" style="width:16px; height:16px;"></i>
        </button>
      `;

      const openBtn = document.getElementById('btn-open-checkout');
      if (openBtn) openBtn.addEventListener('click', openCheckout);
      if (window.lucide) window.lucide.createIcons();
    }

    if (itemsContainer) {
      itemsContainer.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-cart-action]');
        if (!btn) return;
        const id = Number(btn.dataset.itemId);
        const action = btn.dataset.cartAction;
        if (action === 'remove') window.removeCartItem(id);
        if (action === 'dec') window.updateCartQty(id, -1);
        if (action === 'inc') window.updateCartQty(id, 1);
        renderCart();
      });
    }

    if (shippingForm) {
      shippingForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const phone = phoneInput ? phoneInput.value : '';
        const msgEl = document.getElementById('confirm-wa-msg');
        if (msgEl) {
          msgEl.innerHTML = `Pastikan nomor WhatsApp <strong>${window.escapeHtml(phone)}</strong> benar, karena rincian tagihan (invoice) akan dikirimkan ke nomor tersebut.`;
        }
        if (confirmWaModal) confirmWaModal.style.display = 'flex';
        if (window.lucide) window.lucide.createIcons();
      });
    }

    document.querySelectorAll('.js-close-checkout').forEach(btn => {
      btn.addEventListener('click', closeCheckout);
    });
    document.querySelectorAll('.js-cancel-wa').forEach(btn => {
      btn.addEventListener('click', () => {
        if (confirmWaModal) confirmWaModal.style.display = 'none';
      });
    });

    const proceedWaBtn = document.getElementById('btn-proceed-wa');
    if (proceedWaBtn) {
      proceedWaBtn.addEventListener('click', () => {
        if (confirmWaModal) confirmWaModal.style.display = 'none';
        document.getElementById('checkout-step-1').style.display = 'none';
        document.getElementById('checkout-box').style.maxWidth = '450px';
        document.getElementById('checkout-step-2').style.display = 'block';
      });
    }

    const copyOrderBtn = document.getElementById('btn-copy-order-id');
    if (copyOrderBtn) {
      copyOrderBtn.addEventListener('click', () => {
        const orderText = document.getElementById('created-order-id')?.textContent || '';
        if (orderText && navigator.clipboard) {
          navigator.clipboard.writeText(orderText);
          copyOrderBtn.textContent = '\u2713 Tersalin!';
        }
      });
    }

    const finishBtn = document.getElementById('btn-finish-checkout');
    if (finishBtn) {
      finishBtn.addEventListener('click', async () => {
        if (isSubmittingOrder) return;
        const cart = window.getCart();
        if (cart.length === 0) return;

        const originalBtnText = finishBtn.textContent;
        isSubmittingOrder = true;
        finishBtn.disabled = true;
        finishBtn.textContent = 'Menyimpan Pesanan...';

        const customerName = document.getElementById('form-name')?.value.trim() || 'Guest';
        const phone = document.getElementById('form-phone')?.value.trim() || '';
        const provinsi = document.getElementById('form-prov')?.value.trim() || '';
        const kabupaten = document.getElementById('form-kab')?.value.trim() || '';
        const kecamatan = document.getElementById('form-kec')?.value.trim() || '';
        const desa = document.getElementById('form-kel')?.value.trim() || '';
        const alamatLengkap = document.getElementById('form-alamat')?.value.trim() || '';

        const items = cart.map(item => ({
          product_id: item.product_id,
          qty: item.qty,
          ukuran: item.size || ''
        }));

        try {
          const apiBase = window.PUBLIC_API_BASE;
          const res = await fetch(`${apiBase}/order`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              nama_pembeli: customerName,
              telepon: phone,
              provinsi,
              kabupaten,
              kecamatan,
              desa,
              alamat_lengkap: alamatLengkap,
              items
            })
          });
          const json = await res.json();

          if (res.ok && json.success) {
            const orderId = json.data.order_id;
            const totalStr = window.formatRp(json.data.total_tagihan);
            const itemSummary = cart.map(i => `- ${i.name} (${i.size || 'Standar'}) x${i.qty}`).join('\n');
            const fullAddressStr = [alamatLengkap, desa, kecamatan, kabupaten, provinsi].filter(Boolean).join(', ');
            const waMessage = `Halo Admin Batu Merapi,\n\nSaya ingin mengonfirmasi pesanan baru:\n*Nomor Order*: ${orderId}\n*Nama*: ${customerName}\n*No. HP*: ${phone}\n*Alamat Pengiriman*: ${fullAddressStr}\n\n*Detail Pesanan*:\n${itemSummary}\n\n*Total Tagihan*: ${totalStr}\n\nMohon informasi selanjutnya untuk pembayaran. Terima kasih!`;

            let targetWa = '6287846725184';
            try {
              const waRes = await fetch(`${apiBase}/settings/whatsapp`);
              const waJson = await waRes.json();
              if (waJson.success && waJson.whatsapp) {
                targetWa = waJson.whatsapp.replace(/[^0-9]/g, '');
              }
            } catch (_) {}

            const waUrl = `https://wa.me/${targetWa}?text=${encodeURIComponent(waMessage)}`;

            window.clearCart();
            renderCart();
            if (shippingForm) shippingForm.reset();

            document.getElementById('checkout-step-2').style.display = 'none';
            const step3 = document.getElementById('checkout-step-3');
            if (step3) {
              document.getElementById('created-order-id').textContent = orderId;
              document.getElementById('created-wa-link').href = waUrl;
              document.getElementById('created-konfirmasi-link').href = `/konfirmasi?order_id=${encodeURIComponent(orderId)}`;
              step3.style.display = 'block';
              if (window.lucide) window.lucide.createIcons();
            }

            window.open(waUrl, '_blank', 'noopener,noreferrer');

            if (window.showGlobalToast) {
              window.showGlobalToast(
                'PESANAN BERHASIL!',
                `Order ${orderId} telah dibuat. Total: ${totalStr}`,
                'success',
                false
              );
            }
          } else {
            alert('Gagal membuat pesanan: ' + (json.message || 'Terjadi kesalahan'));
          }
        } catch (err) {
          console.error('Checkout error:', err);
          alert('Gagal terhubung ke server. Silakan coba lagi.');
        } finally {
          isSubmittingOrder = false;
          finishBtn.disabled = false;
          finishBtn.textContent = originalBtnText;
        }
      });
    }

    renderCart();
  }

  // ─────────────────────────────────────────────
  // 5. PAYMENT CONFIRMATION PAGE (konfirmasi.html)
  // ─────────────────────────────────────────────
  function initKonfirmasiPage() {
    let lastCheckedOrderId = '';
    let orderHasRecordedAddress = false;

    const form = document.getElementById('konfirmasi-form');
    const orderInput = document.getElementById('input-no-order');
    const cekBtn = document.getElementById('btn-cek-order');
    const dateInput = document.getElementById('input-tanggal');
    const fileInput = document.getElementById('input-bukti');
    const resetBtn = document.getElementById('btn-reset-konfirmasi');

    if (dateInput && !dateInput.value) {
      dateInput.value = getWibTodayIso();
    }

    function setStepActive(step) {
      [1, 2, 3].forEach(n => {
        const el = document.getElementById('step-indicator-' + n);
        if (!el) return;
        const badge = el.querySelector('div');
        const label = el.querySelector('span');
        if (n <= step) {
          el.style.borderBottomColor = 'var(--white)';
          if (badge) {
            badge.style.background = 'var(--white)';
            badge.style.color = 'var(--green-dark)';
          }
          if (label) label.style.color = 'var(--white)';
        } else {
          el.style.borderBottomColor = 'rgba(255,255,255,0.35)';
          if (badge) {
            badge.style.background = 'rgba(255,255,255,0.22)';
            badge.style.color = 'var(--white)';
          }
          if (label) label.style.color = 'rgba(255,255,255,0.92)';
        }
      });
    }

    async function checkOrderDetails(rawOrderId) {
      const box = document.getElementById('order-lookup-box');
      const helper = document.getElementById('alamat-helper');
      const alamatInput = document.getElementById('input-alamat');
      const cleanId = String(rawOrderId || '').trim().replace(/^#/, '');

      if (!cleanId) {
        orderHasRecordedAddress = false;
        if (alamatInput) {
          alamatInput.disabled = false;
          alamatInput.required = true;
        }
        if (box) box.style.display = 'none';
        return;
      }
      if (cleanId === lastCheckedOrderId && box && box.style.display === 'block') {
        return;
      }
      lastCheckedOrderId = cleanId;

      if (box) {
        box.style.display = 'block';
        box.style.borderColor = '#cbd5e1';
        box.style.background = '#f8fafc';
        box.innerHTML = '<span style="color:#475569;">Mengecek rincian pesanan...</span>';
      }

      try {
        const res = await fetch(`${window.PUBLIC_API_BASE}/order/track/${encodeURIComponent(cleanId)}`);
        const json = await res.json();

        if (!res.ok || !json.success || !json.data) {
          orderHasRecordedAddress = false;
          if (alamatInput) {
            alamatInput.disabled = false;
            alamatInput.required = true;
          }
          if (box) {
            box.style.borderColor = '#fca5a5';
            box.style.background = '#fef2f2';
            box.innerHTML = `<span style="color:#b91c1c; font-weight:600;">${window.escapeHtml(json.message || 'Nomor order tidak ditemukan. Pastikan ID pesanan sesuai.')}</span>`;
          }
          setStepActive(1);
          return;
        }

        const order = json.data;
        const nominalInput = document.getElementById('input-nominal');
        if (nominalInput && !nominalInput.value.trim() && Number(order.total_tagihan) > 0) {
          nominalInput.value = String(Number(order.total_tagihan));
        }

        const maskedDestination = [order.alamat_lengkap, order.kabupaten, order.provinsi].filter(Boolean).join(', ');
        orderHasRecordedAddress = Boolean(order.has_address);

        if (alamatInput) {
          if (orderHasRecordedAddress) {
            alamatInput.value = '';
            alamatInput.required = false;
            alamatInput.disabled = true;
            alamatInput.placeholder = maskedDestination
              ? `Tercatat: ${maskedDestination} (terkunci demi keamanan)`
              : 'Alamat pengiriman sudah tercatat saat checkout.';
            if (helper) {
              helper.style.color = '#065f46';
              helper.style.fontWeight = '600';
              helper.textContent = 'Alamat pengiriman sudah tercatat dan dikunci demi keamanan. Hubungi Admin WhatsApp jika perlu perubahan alamat.';
            }
          } else {
            alamatInput.disabled = false;
            alamatInput.required = true;
            alamatInput.placeholder = 'Nama jalan, RT/RW, Desa/Kelurahan, Kecamatan, Kabupaten/Kota, Provinsi, Kode Pos...';
            if (helper) {
              helper.style.color = '#92400e';
              helper.style.fontWeight = '600';
              helper.textContent = 'Pesanan ini belum memiliki detail alamat pengiriman. Mohon lengkapi alamat pengiriman di atas.';
            }
          }
        }

        const itemsSummary = (order.order_items && order.order_items.length > 0)
          ? order.order_items.map(it => `${window.escapeHtml(it.products ? it.products.nama : 'Produk')} (x${Number(it.qty) || 1}${it.ukuran ? ', ' + window.escapeHtml(it.ukuran) : ''})`).join(', ')
          : 'Pesanan Kustom';

        const totalFormatted = Number(order.total_tagihan) > 0
          ? 'Rp ' + Number(order.total_tagihan).toLocaleString('id-ID')
          : 'Menunggu Kesepakatan Admin';

        if (box) {
          box.style.borderColor = '#86efac';
          box.style.background = '#f0fdf4';
          box.innerHTML = `
            <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:6px;">
              <strong style="color:#065f46;">Pesanan Ditemukan: ${window.escapeHtml(order.id)}</strong>
              <span style="font-size:12px; font-weight:700; color:#065f46; background:#dcfce7; padding:2px 8px; border-radius:99px;">Tagihan: ${window.escapeHtml(totalFormatted)}</span>
            </div>
            <div style="font-size:12px; color:#334155;"><strong>Pemesan:</strong> ${window.escapeHtml(order.nama_pembeli)} &bull; <strong>Item:</strong> ${itemsSummary}</div>
          `;
        }

        setStepActive(2);
      } catch (err) {
        console.error('Order lookup error:', err);
        if (box) {
          box.style.borderColor = '#fca5a5';
          box.style.background = '#fef2f2';
          box.innerHTML = '<span style="color:#b91c1c; font-weight:600;">Gagal memeriksa pesanan ke server. Silakan coba lagi.</span>';
        }
      }
    }

    if (orderInput) {
      orderInput.addEventListener('blur', () => checkOrderDetails(orderInput.value));
    }
    if (cekBtn && orderInput) {
      cekBtn.addEventListener('click', () => checkOrderDetails(orderInput.value));
    }
    if (fileInput) {
      fileInput.addEventListener('change', () => {
        const placeholder = document.getElementById('file-placeholder');
        const selected = document.getElementById('file-selected');
        const fileName = document.getElementById('file-name');
        if (fileInput.files && fileInput.files.length > 0) {
          if (fileName) fileName.textContent = fileInput.files[0].name;
          if (placeholder) placeholder.style.display = 'none';
          if (selected) selected.style.display = 'block';
          setStepActive(2);
        } else {
          if (placeholder) placeholder.style.display = 'block';
          if (selected) selected.style.display = 'none';
        }
      });
    }

    if (form) {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const nama = document.getElementById('input-nama').value.trim();
        const noOrder = document.getElementById('input-no-order').value.trim().replace(/^#/, '');
        const teleponPembeliEl = document.getElementById('input-telepon-pemesan');
        const teleponPembeli = teleponPembeliEl ? teleponPembeliEl.value.trim() : '';
        const bankPengirim = document.getElementById('input-bank').value.trim();
        const tanggalTransfer = document.getElementById('input-tanggal').value;
        const rawNominal = document.getElementById('input-nominal').value.replace(/\D/g, '');
        const noRekening = document.getElementById('input-norek').value.trim();
        const alamatEl = document.getElementById('input-alamat');
        const alamatLengkap = alamatEl ? alamatEl.value.trim() : '';
        const catatan = document.getElementById('input-catatan').value.trim();

        if (!teleponPembeli) {
          alert('Harap isi No. WhatsApp / Telepon Pemesan sesuai saat checkout.');
          return;
        }
        if (!orderHasRecordedAddress && !alamatLengkap) {
          alert('Harap lengkapi Alamat Lengkap Pengiriman terlebih dahulu.');
          return;
        }
        if (!fileInput || !fileInput.files || fileInput.files.length === 0) {
          alert('Harap upload bukti transfer terlebih dahulu.');
          return;
        }

        const formData = new FormData();
        formData.append('order_id', noOrder);
        formData.append('telepon_pembeli', teleponPembeli);
        formData.append('nama_pengirim', nama);
        formData.append('bank_pengirim', bankPengirim);
        formData.append('no_rekening', noRekening);
        formData.append('tanggal_transfer', tanggalTransfer);
        formData.append('nominal', rawNominal || '0');
        if (!orderHasRecordedAddress && alamatLengkap) {
          formData.append('alamat_lengkap', alamatLengkap);
        }
        formData.append('catatan', catatan);
        formData.append('bukti', fileInput.files[0]);

        const submitBtn = form.querySelector('button[type="submit"]');
        const originalText = submitBtn.innerHTML;
        submitBtn.disabled = true;
        submitBtn.innerHTML = '<i data-lucide="loader" style="width:18px;height:18px;display:inline-block;vertical-align:middle;margin-right:8px;animation:spin 1s linear infinite;"></i> Mengirim...';
        if (window.lucide) window.lucide.createIcons({ root: submitBtn });

        try {
          const res = await fetch(`${window.PUBLIC_API_BASE}/pembayaran`, {
            method: 'POST',
            body: formData
          });
          const json = await res.json();

          if (res.ok && json.success) {
            setStepActive(3);
            form.style.display = 'none';
            const successView = document.getElementById('success-view');
            if (successView) successView.style.display = 'block';
            const nameEl = document.getElementById('success-name');
            if (nameEl) nameEl.textContent = nama;
            if (window.lucide) window.lucide.createIcons();
          } else {
            alert('Gagal: ' + (json.message || 'Terjadi kesalahan'));
            submitBtn.disabled = false;
            submitBtn.innerHTML = originalText;
            if (window.lucide) window.lucide.createIcons({ root: submitBtn });
          }
        } catch (err) {
          console.error('Payment confirmation error:', err);
          alert('Gagal terhubung ke server. Silakan coba lagi.');
          submitBtn.disabled = false;
          submitBtn.innerHTML = originalText;
          if (window.lucide) window.lucide.createIcons({ root: submitBtn });
        }
      });
    }

    if (resetBtn && form) {
      resetBtn.addEventListener('click', () => {
        form.reset();
        const placeholder = document.getElementById('file-placeholder');
        const selected = document.getElementById('file-selected');
        if (placeholder) placeholder.style.display = 'block';
        if (selected) selected.style.display = 'none';
        const box = document.getElementById('order-lookup-box');
        if (box) box.style.display = 'none';
        lastCheckedOrderId = '';
        orderHasRecordedAddress = false;
        const alamatEl = document.getElementById('input-alamat');
        if (alamatEl) {
          alamatEl.disabled = false;
          alamatEl.required = true;
          alamatEl.placeholder = 'Nama jalan, RT/RW, Desa/Kelurahan, Kecamatan, Kabupaten/Kota, Provinsi, Kode Pos...';
        }
        if (dateInput) dateInput.value = getWibTodayIso();
        const submitBtn = form.querySelector('button[type="submit"]');
        if (submitBtn) submitBtn.disabled = false;
        setStepActive(1);
        form.style.display = 'block';
        const successView = document.getElementById('success-view');
        if (successView) successView.style.display = 'none';
      });
    }

    const params = new URLSearchParams(window.location.search);
    const orderIdParam = params.get('order_id') || params.get('id');
    if (orderIdParam && orderInput) {
      orderInput.value = orderIdParam.trim();
      checkOrderDetails(orderIdParam.trim());
    }
  }

  // ─────────────────────────────────────────────
  // 6. CARA PESAN PAGE (cara-pesan.html)
  // ─────────────────────────────────────────────
  function initCaraPesanPage() {
    const faqCont = document.getElementById('faq-container');
    if (!faqCont) return;

    const faqs = [
      {
        q: 'Apakah produk bisa custom ukuran?',
        a: 'Ya, kami melayani custom ukuran dengan waktu produksi 14 hari kerja. Hubungi kami via WhatsApp untuk informasi lebih lanjut.'
      },
      {
        q: 'Bagaimana jika produk rusak saat pengiriman?',
        a: 'Semua produk dikemas dengan sangat aman. Jika terjadi kerusakan, dokumentasikan dan hubungi kami dalam 2 x 24 jam. Kami akan segera menangani klaim Anda.'
      },
      {
        q: 'Apakah ada garansi produk?',
        a: 'Produk kami terbuat dari batu alam asli yang sangat tahan lama. Kami memberikan garansi kepuasan produk selama 7 hari setelah penerimaan.'
      },
      {
        q: 'Berapa lama waktu pengiriman?',
        a: 'Estimasi pengiriman 5 hari kerja untuk Pulau Jawa, 10 hari kerja untuk luar Jawa, setelah pembayaran dikonfirmasi.'
      }
    ];

    faqCont.innerHTML = faqs.map((f, i) => `
      <div class="cp-faq-item">
        <button type="button" class="cp-faq-question" aria-expanded="false" aria-controls="faq-answer-${i}">
          <span class="cp-faq-q-text">${window.escapeHtml(f.q)}</span>
          <span class="cp-faq-arrow" aria-hidden="true">
            <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
              <path d="M5 7.5L10 12.5L15 7.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
            </svg>
          </span>
        </button>
        <div class="cp-faq-answer" id="faq-answer-${i}">
          <p>${window.escapeHtml(f.a)}</p>
        </div>
      </div>
    `).join('');

    faqCont.addEventListener('click', (e) => {
      const btn = e.target.closest('.cp-faq-question');
      if (!btn) return;
      const item = btn.closest('.cp-faq-item');
      if (!item) return;
      const isOpen = item.classList.toggle('open');
      btn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    });
  }

  // ─────────────────────────────────────────────
  // 7. TENTANG KAMI PAGE (tentang.html)
  // ─────────────────────────────────────────────
  function initTentangPage() {
    const valuesEl = document.getElementById('values-container');
    if (valuesEl) {
      const values = [
        { title: 'Batu Alam Asli', desc: 'Semua produk kami terbuat dari batu alam pilihan, dipilih langsung dari sumbernya untuk memastikan kualitas terbaik.', icon: 'gem' },
        { title: 'Pengrajin Lokal', desc: 'Kami bekerja sama dengan pengrajin lokal berpengalaman dari Magelang yang mewarisi teknik pahat tradisional turun-temurun.', icon: 'hammer' },
        { title: 'Ramah Lingkungan', desc: 'Proses produksi kami memperhatikan kelestarian lingkungan, menggunakan bahan batu yang diambil secara bertanggung jawab.', icon: 'leaf' },
        { title: 'Kualitas Terjamin', desc: 'Setiap produk melewati quality control ketat sebelum dikirim ke pelanggan. Kepuasan Anda adalah prioritas kami.', icon: 'shield-check' }
      ];

      valuesEl.innerHTML = values.map((v, i) => `
        <div class="bm-value-card" style="background: ${i % 2 === 0 ? 'var(--grad-primary)' : 'var(--grad-yellow)'}; color: ${i % 2 === 0 ? 'var(--white)' : 'var(--gray-dark)'};">
          <div style="width:56px;height:56px;border-radius:var(--radius-sm);background:${i % 2 === 0 ? 'rgba(255,255,255,0.18)' : 'rgba(0,0,0,0.08)'};display:flex;align-items:center;justify-content:center;margin:0 auto 14px;">
            <i data-lucide="${v.icon}" style="width:28px;height:28px;color:${i % 2 === 0 ? 'var(--yellow-light)' : 'var(--green-dark)'};"></i>
          </div>
          <div style="font-weight: 800; font-size: 15px; margin-bottom: 10px;">${v.title}</div>
          <p style="font-size: 13px; color: ${i % 2 === 0 ? 'rgba(255,255,255,0.95)' : 'rgba(15,23,42,0.88)'}; line-height: 1.6;">${v.desc}</p>
        </div>
      `).join('');
    }

    const timelineEl = document.getElementById('timeline-container');
    if (timelineEl) {
      const milestones = [
        { year: '2015', title: 'Awal Berdiri', desc: 'BATU MERAPI didirikan di Magelang dengan tim 3 pengrajin dan 12 produk perdana.' },
        { year: '2017', title: 'Ekspansi Online', desc: 'Mulai berjualan secara online, menjangkau pelanggan dari seluruh Indonesia.' },
        { year: '2019', title: 'Kolaborasi Pemkab', desc: 'Resmi bermitra dengan Pemerintah Kabupaten Magelang sebagai UMKM unggulan.' },
        { year: '2022', title: 'Ekspor Perdana', desc: 'Berhasil melakukan ekspor pertama ke Malaysia dan Singapura.' },
        { year: '2025', title: 'Platform Digital', desc: 'Meluncurkan platform e-commerce sendiri untuk pengalaman belanja yang lebih baik.' }
      ];

      let timelineHtml = '<div style="position: absolute; left: 50%; top: 0; bottom: 0; width: 2px; background: var(--gray-mid); transform: translateX(-50%);"></div>';
      timelineHtml += '<div style="display: flex; flex-direction: column; gap: 32px;">';
      milestones.forEach((m, i) => {
        timelineHtml += `<div style="display: flex; gap: 24px; align-items: flex-start; justify-content: ${i % 2 === 0 ? 'flex-start' : 'flex-end'};">`;
        if (i % 2 === 0) {
          timelineHtml += `
            <div style="flex: 1;">
              <div style="background: var(--grad-primary); color: var(--white); border-radius: var(--radius-md); padding: 16px 20px; box-shadow: var(--shadow-md); text-align: right;">
                <div style="font-weight: 800; font-size: 14px; margin-bottom: 4px;">${m.title}</div>
                <p style="font-size: 13px; color: rgba(255,255,255,0.95); line-height: 1.6;">${m.desc}</p>
              </div>
            </div>
            <div style="width: 48px; height: 48px; border-radius: 50%; background: var(--green-dark); color: var(--white); font-weight: 800; font-size: 12px; display: flex; align-items: center; justify-content: center; flex-shrink: 0; z-index: 1; border: 3px solid var(--white); box-shadow: 0 0 0 2px var(--green-dark);">${m.year}</div>
            <div style="flex: 1;"></div>
          `;
        } else {
          timelineHtml += `
            <div style="flex: 1;"></div>
            <div style="width: 48px; height: 48px; border-radius: 50%; background: var(--green-medium); color: var(--white); font-weight: 800; font-size: 12px; display: flex; align-items: center; justify-content: center; flex-shrink: 0; z-index: 1; border: 3px solid var(--white); box-shadow: 0 0 0 2px var(--green-medium);">${m.year}</div>
            <div style="flex: 1;">
              <div style="background: var(--grad-primary); color: var(--white); border-radius: var(--radius-md); padding: 16px 20px; box-shadow: var(--shadow-md);">
                <div style="font-weight: 800; font-size: 14px; margin-bottom: 4px;">${m.title}</div>
                <p style="font-size: 13px; color: rgba(255,255,255,0.95); line-height: 1.6;">${m.desc}</p>
              </div>
            </div>
          `;
        }
        timelineHtml += '</div>';
      });
      timelineHtml += '</div>';
      timelineEl.innerHTML = timelineHtml;
    }

    const locationEl = document.getElementById('location-container');
    if (locationEl) {
      const locationInfo = [
        { title: 'Alamat', desc: 'RT.Banaran RT 04 / RW 16, Sedayu, Kec. Muntilan, Kabupaten Magelang, Jawa Tengah 56412', icon: 'map-pin' },
        { title: 'Telepon', desc: '+62 878-4672-5184', icon: 'phone' },
        { title: 'Email', desc: 'info@batumerapi.id', icon: 'mail' },
        { title: 'Jam Operasional', desc: 'Senin\u2013Sabtu: 08.00\u201317.00 WIB', icon: 'clock' }
      ];
      locationEl.innerHTML = locationInfo.map(c => `
        <div style="display: flex; align-items: flex-start; gap:14px; background:var(--off-white); border-radius:var(--radius-sm); padding:14px 16px; border:1px solid var(--gray-mid);">
          <div style="width:36px;height:36px;border-radius:50%;background:var(--grad-primary);display:flex;align-items:center;justify-content:center;flex-shrink:0;">
            <i data-lucide="${c.icon}" style="width:16px;height:16px;color:var(--white);"></i>
          </div>
          <div>
            <div style="font-weight: 700; font-size: 13px; margin-bottom: 3px; color:var(--text-secondary); text-transform:uppercase; letter-spacing:0.5px;">${c.title}</div>
            <div style="font-size: 14px; color:var(--text-primary); font-weight:500;">${c.desc}</div>
          </div>
        </div>
      `).join('');
    }

    if (window.lucide) window.lucide.createIcons();
  }

  document.addEventListener('DOMContentLoaded', () => {
    const page = document.body.dataset.page || '';
    if (page === 'home') initHomePage();
    else if (page === 'katalog') initCatalogPage();
    else if (page === 'detail') initDetailPage();
    else if (page === 'keranjang') initCartPage();
    else if (page === 'konfirmasi') initKonfirmasiPage();
    else if (page === 'cara-pesan') initCaraPesanPage();
    else if (page === 'tentang') initTentangPage();
  });
})();
