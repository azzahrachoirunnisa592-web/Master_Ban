(() => {
  "use strict";

  const STORAGE = {
    cart: "master-ban-cart-v1",
    weights: "master-ban-weights-v1"
  };
  const API_URL = "api/index.php";
  const criteria = [
    { key: "price", label: "Harga", kind: "cost" },
    { key: "durability", label: "Daya tahan", kind: "benefit" },
    { key: "comfort", label: "Kenyamanan", kind: "benefit" },
    { key: "grip", label: "Cengkeram", kind: "benefit" }
  ];
  const profiles = {
    harian: { price: 40, durability: 20, comfort: 25, grip: 15 },
    jarak: { price: 15, durability: 40, comfort: 30, grip: 15 },
    hujan: { price: 15, durability: 20, comfort: 15, grip: 50 }
  };
  const state = {
    products: [],
    cart: readStored(STORAGE.cart, []),
    session: null,
    csrf: "",
    apiReady: false,
    installationFee: window.MASTER_BAN_DATA.installationFee,
    weights: readStored(STORAGE.weights, profiles.harian),
    view: "beranda",
    catalogPage: 1,
    pageSize: 8,
    ranked: [],
    selectedOutlet: 0,
    map: null,
    toastTimer: null
  };
  const $ = selector => document.querySelector(selector);
  const $$ = selector => Array.from(document.querySelectorAll(selector));
  const money = value => new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(value);
  const escapeHTML = value => String(value == null ? "" : value).replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]);

  function readStored(key, fallback) {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return parsed;
  }

  function store(key, value) {
    localStorage.setItem(key, JSON.stringify(value));
  }

  async function apiRequest(route, options) {
    const request = options || {};
    const method = request.method || "GET";
    const headers = { Accept: "application/json" };
    const fetchOptions = { method, headers, credentials: "same-origin" };
    const query = new URLSearchParams({ route });
    Object.entries(request.query || {}).forEach(([key, value]) => query.set(key, String(value)));
    if (request.body !== undefined) {
      headers["Content-Type"] = "application/json";
      fetchOptions.body = JSON.stringify(request.body);
    }
    if (method !== "GET" && state.csrf) headers["X-CSRF-Token"] = state.csrf;

    let response;
    try {
      response = await fetch(`${API_URL}?${query.toString()}`, fetchOptions);
    } catch (error) {
      throw new Error("Tidak dapat menghubungi API XAMPP. Buka aplikasi melalui http://localhost dan pastikan Apache aktif.");
    }

    let payload;
    try {
      payload = await response.json();
    } catch (error) {
      throw new Error("API tidak mengirim JSON yang valid. Periksa konfigurasi PHP dan log Apache.");
    }
    if (!response.ok) {
      if (response.status === 401 && route !== "login") {
        setRole(null);
      }
      throw new Error(payload.error || `Permintaan gagal (${response.status}).`);
    }
    return payload;
  }

  async function refreshProducts() {
    const result = await apiRequest("products");
    state.products = result.products;
    state.installationFee = Number(result.installationFee);
    state.apiReady = true;
    populateConsultOptions();
    renderCatalog();
    renderCart();
  }

  async function initializeBackend() {
    try {
      const result = await apiRequest("me");
      state.csrf = result.csrf;
      await refreshProducts();
      setRole(result.user);
    } catch (error) {
      setRole(null);
      showToast(error.message, true);
    }
  }

  function showToast(message, isError) {
    const toast = $("#toast");
    toast.textContent = message;
    toast.classList.toggle("is-error", Boolean(isError));
    toast.classList.add("is-visible");
    window.clearTimeout(state.toastTimer);
    state.toastTimer = window.setTimeout(() => toast.classList.remove("is-visible"), 2800);
  }

  function setRole(session) {
    state.session = session;
    $("#loginCard").hidden = false;
    $("#registerCard").hidden = true;
    document.body.classList.remove("is-guest", "is-member", "is-admin");
    document.body.classList.add(session ? (session.role === "admin" ? "is-admin" : "is-member") : "is-guest");
    $("#who").textContent = session ? `${session.name} · ${session.role === "admin" ? "Admin" : "Pengguna"}` : "Anda belum masuk";
    renderCatalog();
    if (state.apiReady) renderCart();
    renderWeights();
    if (state.view === "saw") renderSaw();
    syncSelectedMenu();
  }

  function openTab(name) {
    const target = $(`#view-${CSS.escape(name)}`);
    if (!target) return;
    if ((name === "transaksi" || name === "saw") && !state.session) {
      showToast("Silakan masuk terlebih dahulu untuk membuka halaman ini.", true);
      openTab("masuk");
      return;
    }
    if (name === "saw" && state.session.role !== "admin") {
      showToast("Halaman perhitungan SAW hanya tersedia untuk admin.", true);
      return;
    }
    $$(".view").forEach(view => view.classList.toggle("is-active", view === target));
    $("#menuLabel").textContent = ({ beranda: "Beranda", layanan: "Layanan", outlet: "Outlet", konsultasi: "Konsultasi ban", katalog: "Katalog ban", transaksi: "Transaksi", saw: "Perhitungan SAW", masuk: "Masuk" })[name] || name;
    $$("#menuPanel [data-tab]").forEach(button => button.classList.toggle("is-selected", button.dataset.tab === name));
    $("#menuPanel").hidden = true;
    $("#menuBtn").setAttribute("aria-expanded", "false");
    state.view = name;
    if (name === "outlet") renderOutlets();
    if (name === "katalog") renderCatalog();
    if (name === "konsultasi") {
      populateConsultOptions();
      renderWeights();
      if (!state.ranked.length) renderEmptyResults("Lengkapi kebutuhan pelanggan lalu hitung rekomendasi untuk melihat peringkat ban.");
    }
    if (name === "transaksi") renderCart();
    if (name === "saw") renderSaw();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function syncSelectedMenu() {
    $$("#menuPanel [data-tab]").forEach(button => button.classList.toggle("is-selected", button.dataset.tab === state.view));
  }

  function activeProducts() {
    return state.products.filter(product => product.active && Number(product.stock) > 0);
  }

  function populateConsultOptions() {
    const products = activeProducts();
    const sizes = [...new Set(products.map(product => product.size))].sort();
    const size = $("#f-size");
    const previousSize = size.value;
    size.innerHTML = `<option value="">Pilih ukuran ban</option>${sizes.map(item => `<option value="${escapeHTML(item)}">${escapeHTML(item)}</option>`).join("")}`;
    if (sizes.includes(previousSize)) size.value = previousSize;
    $("#motorList").innerHTML = ["Honda Vario 125", "Honda Beat", "Honda Scoopy", "Yamaha NMAX", "Yamaha Mio", "Yamaha Aerox", "Suzuki Nex"].map(model => `<option value="${model}"></option>`).join("");
    const budget = $("#f-budget");
    if (!budget.options.length) {
      budget.innerHTML = `<option value="0">Tidak dibatasi</option><option value="250000">Maks. Rp250.000</option><option value="350000">Maks. Rp350.000</option><option value="450000">Maks. Rp450.000</option><option value="600000">Maks. Rp600.000</option>`;
    }
  }

  function selectedType() {
    return $('input[name="type"]:checked').value;
  }

  function getEligibleProducts() {
    const size = $("#f-size").value;
    if (!size) return [];
    const type = selectedType();
    const budget = Number($("#f-budget").value);
    return activeProducts().filter(product => (!size || product.size === size) &&
      (type === "Sesuaikan" || product.type === type) &&
      (!budget || product.price <= budget));
  }

  function normalizeWeights(weights) {
    const total = criteria.reduce((sum, item) => sum + Math.max(0, Number(weights[item.key]) || 0), 0);
    if (!total) return profiles.harian;
    return Object.fromEntries(criteria.map(item => [item.key, Math.max(0, Number(weights[item.key]) || 0) / total]));
  }

  function renderWeights() {
    const normalized = normalizeWeights(state.weights);
    $("#weightList").innerHTML = criteria.map(item => {
      const percent = Math.round(normalized[item.key] * 100);
      return `<div class="weight-row"><label for="weight-${item.key}">${item.label}</label><input id="weight-${item.key}" type="range" min="1" max="100" value="${percent}" data-weight="${item.key}" aria-label="Bobot ${item.label}"><span class="weight-value">${percent}%</span></div>`;
    }).join("");
  }

  function calculateRecommendations() {
    if (!$("#f-size").value) {
      state.ranked = [];
      renderEmptyResults("Pilih ukuran ban terlebih dahulu agar rekomendasi hanya membandingkan ban yang sesuai.");
      $("#resultMeta").textContent = "Ukuran ban belum dipilih.";
      $("#f-size").focus();
      return;
    }
    const pool = getEligibleProducts();
    if (!pool.length) {
      state.ranked = [];
      renderEmptyResults("Belum ada ban stok tersedia yang cocok. Coba ukuran, tipe, atau kisaran anggaran lain.");
      $("#resultMeta").textContent = "Tidak ada produk yang sesuai dengan filter.";
      return;
    }
    const weights = normalizeWeights(state.weights);
    const minPrice = Math.min(...pool.map(product => Number(product.price)));
    const maxValues = Object.fromEntries(criteria.filter(item => item.kind === "benefit").map(item => [item.key, Math.max(...pool.map(product => Number(product[item.key]) || 0))]));
    state.ranked = pool.map(product => {
      const score = criteria.reduce((total, item) => {
        const value = Number(product[item.key]) || 0;
        const normalized = item.kind === "cost" ? minPrice / value : (maxValues[item.key] ? value / maxValues[item.key] : 0);
        return total + normalized * weights[item.key];
      }, 0);
      return { product, score };
    }).sort((a, b) => b.score - a.score || a.product.price - b.product.price);
    const customer = $("#f-customer").value.trim();
    $("#resultMeta").textContent = `${state.ranked.length} pilihan sesuai${customer ? ` untuk ${customer}` : ""}. Skor dihitung dari bobot kriteria yang dipilih.`;
    $("#results").innerHTML = state.ranked.map(({ product, score }, index) => `
      <article class="rank-card">
        <div class="rank-num">${index === 0 ? "★" : `#${index + 1}`}</div>
        <div><h3>${escapeHTML(product.brand)} ${escapeHTML(product.name)}</h3>
          <p>${escapeHTML(product.size)} · ${escapeHTML(product.type)} · Stok ${product.stock}</p>
          <strong>${money(product.price)}</strong>
          <div class="rank-actions">
            <button type="button" class="btn btn-ghost btn-sm" data-product-view="${escapeHTML(product.code)}">Detail</button>
            <button type="button" class="btn btn-primary btn-sm" data-cart-add="${escapeHTML(product.code)}">Pilih ban</button>
          </div>
        </div>
        <div class="rank-score">${score.toFixed(4)}<small class="hint" style="display:block">Skor SAW</small></div>
      </article>`).join("");
  }

  function renderEmptyResults(message) {
    $("#results").innerHTML = `<div class="empty-state">${escapeHTML(message)}</div>`;
  }

  function renderCatalog() {
    if (!$("#catBody")) return;
    const brands = [...new Set(state.products.map(product => product.brand))].sort();
    const sizes = [...new Set(state.products.map(product => product.size))].sort();
    const brandSelect = $("#cat-brand");
    const brandValue = brandSelect.value;
    brandSelect.innerHTML = `<option value="">Semua merek</option>${brands.map(brand => `<option value="${escapeHTML(brand)}">${escapeHTML(brand)}</option>`).join("")}`;
    brandSelect.value = brands.includes(brandValue) ? brandValue : "";
    const sizeSelect = $("#cat-size");
    const sizeValue = sizeSelect.value;
    sizeSelect.innerHTML = `<option value="">Semua ukuran</option>${sizes.map(size => `<option value="${escapeHTML(size)}">${escapeHTML(size)}</option>`).join("")}`;
    sizeSelect.value = sizes.includes(sizeValue) ? sizeValue : "";

    const query = $("#catSearch").value.trim().toLowerCase();
    const selectedBrand = brandSelect.value;
    const selectedSize = sizeSelect.value;
    const selectedTypeFilter = $("#cat-type").value;
    const activeStatus = $("#cat-status").value !== "nonaktif";
    const filtered = state.products.filter(product =>
      product.active === activeStatus &&
      (!selectedBrand || product.brand === selectedBrand) &&
      (!selectedSize || product.size === selectedSize) &&
      (!selectedTypeFilter || product.type === selectedTypeFilter) &&
      (!query || `${product.code} ${product.brand} ${product.name} ${product.size}`.toLowerCase().includes(query))
    );
    const pages = Math.max(1, Math.ceil(filtered.length / state.pageSize));
    state.catalogPage = Math.min(state.catalogPage, pages);
    const pageRows = filtered.slice((state.catalogPage - 1) * state.pageSize, state.catalogPage * state.pageSize);
    $("#catCount").textContent = `${filtered.length} produk ${activeStatus ? "aktif" : "nonaktif"} · Tersimpan di database`;
    $("#catBody").innerHTML = pageRows.length ? pageRows.map(product => `
      <tr>
        <td><strong>${escapeHTML(product.code)}</strong></td>
        <td>${escapeHTML(product.brand)}<br><span class="hint">${escapeHTML(product.name)}</span></td>
        <td>${escapeHTML(product.size)}</td><td>${escapeHTML(product.type)}</td>
        <td class="num">${money(product.price)}</td><td>${product.durability}/5</td><td>${product.comfort}/5</td><td>${product.grip}/5</td>
        <td>${product.stock === 0 ? '<span class="tag tag-danger">Habis</span>' : product.stock < 4 ? `<span class="tag tag-warn">${product.stock}</span>` : product.stock}</td>
        <td>${state.session && state.session.role === "admin" ? `<button class="btn btn-ghost btn-sm" data-product-edit="${escapeHTML(product.code)}">Edit</button> <button class="btn btn-ghost btn-sm" data-product-toggle="${escapeHTML(product.code)}">${product.active ? "Nonaktifkan" : "Aktifkan"}</button>` : ""}</td>
      </tr>`).join("") : `<tr><td colspan="10"><div class="empty-state">Tidak ada produk yang cocok dengan pencarian.</div></td></tr>`;
    $("#pager").innerHTML = Array.from({ length: pages }, (_, index) => `<button type="button" class="${state.catalogPage === index + 1 ? "is-active" : ""}" data-page="${index + 1}" aria-label="Halaman ${index + 1}">${index + 1}</button>`).join("");
  }

  function renderOutlets() {
    const outlets = window.MASTER_BAN_DATA.outlets;
    $("#outletList").innerHTML = outlets.map((outlet, index) => `
      <article class="outlet-card ${index === state.selectedOutlet ? "is-selected" : ""}">
        <h3>${escapeHTML(outlet.name)}</h3>
        <p>${escapeHTML(outlet.address)}<br>${escapeHTML(outlet.hours)}</p>
        <button type="button" class="btn btn-ghost btn-sm" data-outlet="${index}">Tampilkan di peta</button>
      </article>`).join("");
    const outlet = outlets[state.selectedOutlet] || outlets[0];
    if (window.L && window.L.map && outlet) {
      if (!state.map) {
        state.map = L.map("outletMap").setView([outlet.lat, outlet.lng], 15);
        L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
          attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
          maxZoom: 19
        }).addTo(state.map);
        state.mapMarker = L.marker([outlet.lat, outlet.lng]).addTo(state.map);
      } else {
        state.map.setView([outlet.lat, outlet.lng], 15);
        state.mapMarker.setLatLng([outlet.lat, outlet.lng]);
      }
      state.mapMarker.bindPopup(`<strong>${escapeHTML(outlet.name)}</strong><br>${escapeHTML(outlet.address)}`);
      window.setTimeout(() => state.map.invalidateSize(), 50);
    } else {
      $("#outletMap").innerHTML = `<div class="map-fallback"><div><strong>Peta outlet</strong><span>${escapeHTML(outlet ? outlet.address : "Alamat outlet belum tersedia.")}</span><p class="hint">Peta interaktif perlu koneksi internet. Alamat cabang ditampilkan di atas.</p><a href="https://www.openstreetmap.org/search?query=${encodeURIComponent(outlet ? outlet.address : "Master Ban Metro")}" target="_blank" rel="noopener noreferrer">Buka peta</a></div></div>`;
    }
  }

  function renderSaw() {
    const size = $("#f-size").value || "Belum dipilih";
    const type = selectedType();
    const budget = Number($("#f-budget").value);
    const pool = getEligibleProducts();
    $("#sawParams").innerHTML = `<span>Ukuran: ${escapeHTML(size)}</span><span>Tipe: ${escapeHTML(type)}</span><span>Anggaran: ${budget ? money(budget) : "Tidak dibatasi"}</span><span>Alternatif tersedia: ${pool.length}</span>`;
    const weights = normalizeWeights(state.weights);
    $("#matW").innerHTML = criteria.map(item => `<div class="sum-line"><span>${item.label}</span><strong>${(weights[item.key] * 100).toFixed(1)}%</strong></div>`).join("");
    $("#sawFormula").textContent = `W = ${criteria.map(item => `${item.label} ${(weights[item.key] * 100).toFixed(1)}%`).join(" · ")}`;
    if (!pool.length) {
      const message = $("#f-size").value ? "Tidak ada alternatif yang cocok dengan parameter konsultasi." : "Pilih ukuran ban di halaman konsultasi untuk membandingkan alternatif yang sesuai.";
      ["#matX", "#matR", "#matV"].forEach(selector => { $(selector).innerHTML = `<div class="empty-state">${message}</div>`; });
      return;
    }
    const minPrice = Math.min(...pool.map(product => product.price));
    const maxValues = Object.fromEntries(criteria.filter(item => item.kind === "benefit").map(item => [item.key, Math.max(...pool.map(product => product[item.key]))]));
    const rows = pool.map(product => {
      const normalized = Object.fromEntries(criteria.map(item => [item.key, item.kind === "cost" ? minPrice / product.price : product[item.key] / maxValues[item.key]]));
      const score = criteria.reduce((sum, item) => sum + normalized[item.key] * weights[item.key], 0);
      return { product, normalized, score };
    }).sort((a, b) => b.score - a.score);
    const table = (heading, values) => `<table class="tbl"><thead><tr><th>Alternatif</th>${criteria.map(item => `<th>${item.label}</th>`).join("")}</tr></thead><tbody>${values.map(row => `<tr><td>${escapeHTML(row.product.code)} · ${escapeHTML(row.product.brand)} ${escapeHTML(row.product.name)}</td>${criteria.map(item => `<td>${typeof row[item.key] === "number" ? row[item.key].toFixed(3) : row[item.key]}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
    $("#matX").innerHTML = table("X", rows.map(row => ({ product: row.product, price: row.product.price, durability: row.product.durability, comfort: row.product.comfort, grip: row.product.grip })));
    $("#matR").innerHTML = table("R", rows.map(row => ({ product: row.product, ...row.normalized })));
    $("#matV").innerHTML = `<table class="tbl"><thead><tr><th>Rank</th><th>Produk</th><th>Nilai preferensi</th></tr></thead><tbody>${rows.map((row, index) => `<tr><td>${index + 1}</td><td>${escapeHTML(row.product.brand)} ${escapeHTML(row.product.name)} · ${escapeHTML(row.product.size)}</td><td>${row.score.toFixed(4)}</td></tr>`).join("")}</tbody></table>`;
  }

  function cartProduct(code) {
    return state.products.find(product => product.code === code && product.active);
  }

  function addToCart(code) {
    if (!state.session) {
      showToast("Silakan masuk untuk menambahkan ban ke transaksi.", true);
      openTab("masuk");
      return;
    }
    const product = cartProduct(code);
    if (!product || product.stock < 1) {
      showToast("Produk tidak tersedia atau stok sudah habis.", true);
      return;
    }
    const line = state.cart.find(item => item.code === code);
    if (line && line.qty >= product.stock) {
      showToast("Jumlah di keranjang sudah mencapai stok yang tersedia.", true);
      return;
    }
    if (line) line.qty += 1;
    else state.cart.push({ code, qty: 1 });
    store(STORAGE.cart, state.cart);
    renderCart();
    showToast(`${product.brand} ${product.name} ditambahkan ke transaksi.`);
  }

  function cartTotals() {
    return state.cart.reduce((totals, item) => {
      const product = cartProduct(item.code);
      if (!product) return totals;
      totals.items += item.qty;
      totals.products += product.price * item.qty;
      totals.installation += state.installationFee * item.qty;
      return totals;
    }, { items: 0, products: 0, installation: 0 });
  }

  function renderCart() {
    if (!$("#cartList")) return;
    if (!state.apiReady) {
      $("#cartCount").textContent = state.cart.reduce((count, item) => count + item.qty, 0) || "";
      return;
    }
    state.cart = state.cart.filter(item => cartProduct(item.code));
    store(STORAGE.cart, state.cart);
    const list = $("#cartList");
    const sum = $("#cartSum");
    const totals = cartTotals();
    $("#cartCount").textContent = totals.items || "";
    if (!state.cart.length) {
      list.innerHTML = '<div class="card"><div class="empty-state">Keranjang masih kosong. Pilih ban dari halaman konsultasi untuk memulai transaksi.</div></div>';
      sum.innerHTML = `<h2 class="card-title">Ringkasan transaksi</h2><p class="hint">Pilih ban untuk melihat estimasi biaya.</p>`;
      return;
    }

    list.innerHTML = `<div class="card"><h2 class="card-title">Ban yang dipilih</h2>${state.cart.map(item => {
      const product = cartProduct(item.code);
      return `<div class="cart-item"><div><h3>${escapeHTML(product.brand)} ${escapeHTML(product.name)}</h3><p>${escapeHTML(product.size)} · ${money(product.price)} per ban · Ongkos pasang ${money(state.installationFee)}</p></div><div class="quantity"><button type="button" data-qty="-1" data-code="${escapeHTML(item.code)}" aria-label="Kurangi jumlah">−</button><strong>${item.qty}</strong><button type="button" data-qty="1" data-code="${escapeHTML(item.code)}" aria-label="Tambah jumlah">+</button></div><button type="button" class="btn btn-danger btn-sm" data-cart-remove="${escapeHTML(item.code)}">Hapus</button></div>`;
    }).join("")}</div>`;
    sum.innerHTML = `<h2 class="card-title">Ringkasan transaksi</h2><div class="sum-line"><span>Jumlah ban</span><strong>${totals.items}</strong></div><div class="sum-line"><span>Subtotal ban</span><strong>${money(totals.products)}</strong></div><div class="sum-line"><span>Ongkos pemasangan</span><strong>${money(totals.installation)}</strong></div><div class="sum-line sum-total"><span>Total transaksi</span><strong>${money(totals.products + totals.installation)}</strong></div><p class="hint">Pembayaran tunai/QRIS diproses di outlet.</p><button type="button" class="btn btn-primary btn-block" data-checkout>Konfirmasi &amp; buat bukti transaksi</button>`;
  }

  function clearRecommendations(message) {
    state.ranked = [];
    renderEmptyResults(message);
    $("#resultMeta").textContent = "Parameter berubah. Hitung ulang rekomendasi untuk melihat peringkat terbaru.";
  }

  function changeQuantity(code, change) {
    const item = state.cart.find(line => line.code === code);
    const product = cartProduct(code);
    if (!item || !product) return;
    const next = item.qty + change;
    if (next < 1) state.cart = state.cart.filter(line => line.code !== code);
    else if (next > product.stock) {
      showToast("Jumlah melebihi stok yang tersedia.", true);
      return;
    } else item.qty = next;
    store(STORAGE.cart, state.cart);
    renderCart();
  }

  async function completeCheckout() {
    if (!state.cart.length) return;
    const result = await apiRequest("orders", {
      method: "POST",
      body: {
        customerName: $("#f-customer").value.trim(),
        items: state.cart.map(item => ({ code: item.code, qty: item.qty }))
      }
    });
    const order = result.order;
    const receipt = `<div class="note-demo">Transaksi ${escapeHTML(order.number)} · ${new Date(order.createdAt).toLocaleString("id-ID")}</div><p>Pelanggan: <strong>${escapeHTML(order.customerName)}</strong></p><table class="tbl"><thead><tr><th>Produk</th><th>Qty</th><th>Jumlah</th></tr></thead><tbody>${order.items.map(item => `<tr><td>${escapeHTML(item.name)}<br>${escapeHTML(item.size)}</td><td>${item.qty}</td><td>${money(item.lineTotal)}</td></tr>`).join("")}</tbody></table><div class="sum-line"><span>Subtotal ban</span><strong>${money(order.subtotal)}</strong></div><div class="sum-line"><span>Ongkos pemasangan</span><strong>${money(order.installationTotal)}</strong></div><div class="sum-line sum-total"><span>Total transaksi</span><strong>${money(order.total)}</strong></div><p class="hint">Transaksi dan pengurangan stok telah tersimpan di database. Pembayaran diproses di outlet.</p>`;
    state.cart = [];
    store(STORAGE.cart, state.cart);
    openModal("Bukti transaksi", receipt, [{ label: "Tutup", className: "btn btn-ghost", action: "close" }]);
    showToast("Transaksi berhasil disimpan di database.");
    try {
      await refreshProducts();
    } catch (error) {
      showToast(`Transaksi tersimpan, tetapi pembaruan katalog gagal: ${error.message}`, true);
    }
  }

  function openModal(title, body, buttons) {
    $("#modalTitle").textContent = title;
    $("#modalBody").innerHTML = body;
    $("#modalFoot").innerHTML = buttons.map(button => `<button type="button" class="${button.className}" data-modal-action="${button.action}">${button.label}</button>`).join("");
    $("#modal").hidden = false;
    const firstField = $("#modalBody input");
    if (firstField) firstField.focus();
  }

  function closeModal() {
    $("#modal").hidden = true;
    $("#modalBody").innerHTML = "";
    $("#modalFoot").innerHTML = "";
  }

  function showProduct(code) {
    const product = state.products.find(item => item.code === code);
    if (!product) return;
    openModal(`${product.brand} ${product.name}`, `
      <p class="hint">${escapeHTML(product.code)} · ${escapeHTML(product.size)} · ${escapeHTML(product.type)}</p>
      <div class="sum-line"><span>Harga</span><strong>${money(product.price)}</strong></div>
      <div class="sum-line"><span>Stok</span><strong>${product.stock}</strong></div>
      <div class="sum-line"><span>Daya tahan</span><strong>${product.durability}/5</strong></div>
      <div class="sum-line"><span>Kenyamanan</span><strong>${product.comfort}/5</strong></div>
      <div class="sum-line"><span>Cengkeram</span><strong>${product.grip}/5</strong></div>
      <p class="note-demo">Harga dan stok diambil dari database cabang. Konfirmasi kembali ketersediaan sebelum transaksi.</p>`,
      [{ label: "Tutup", className: "btn btn-ghost", action: "close" }, ...(product.stock > 0 && product.active ? [{ label: "Pilih ban", className: "btn btn-primary", action: `add:${product.code}` }] : [])]);
  }

  function productForm(product) {
    const editing = Boolean(product);
    const value = key => escapeHTML(product ? product[key] : "");
    const options = (items, selected) => items.map(item => `<option ${String(item) === String(selected) ? "selected" : ""}>${escapeHTML(item)}</option>`).join("");
    openModal(editing ? "Edit data ban" : "Tambah ban", `
      <form id="productForm" class="modal-form">
        <label class="field"><span>Kode produk</span><input name="code" required value="${value("code")}" ${editing ? "readonly" : ""}></label>
        <label class="field"><span>Merek</span><input name="brand" required value="${value("brand")}"></label>
        <label class="field"><span>Nama produk</span><input name="name" required value="${value("name")}"></label>
        <label class="field"><span>Ukuran</span><input name="size" required placeholder="80/90-14" value="${value("size")}"></label>
        <label class="field"><span>Tipe</span><select name="type">${options(["Tubeless", "Tube Type"], product ? product.type : "Tubeless")}</select></label>
        <label class="field"><span>Harga (Rp)</span><input name="price" type="number" min="1" required value="${value("price")}"></label>
        <label class="field"><span>Daya tahan (1–5)</span><input name="durability" type="number" min="1" max="5" required value="${value("durability") || 3}"></label>
        <label class="field"><span>Kenyamanan (1–5)</span><input name="comfort" type="number" min="1" max="5" required value="${value("comfort") || 3}"></label>
        <label class="field"><span>Cengkeram (1–5)</span><input name="grip" type="number" min="1" max="5" required value="${value("grip") || 3}"></label>
        <label class="field"><span>Stok</span><input name="stock" type="number" min="0" required value="${value("stock") || 0}"></label>
      </form>
      <p class="hint">Nilai kriteria produk menggunakan skala contoh 1 sampai 5.</p>`,
      [{ label: "Batal", className: "btn btn-ghost", action: "close" }, { label: "Simpan", className: "btn btn-primary", action: "save-product" }]);
  }

  async function saveProduct() {
    const form = $("#productForm");
    if (!form.reportValidity()) return;
    const fields = new FormData(form);
    const product = {
      code: String(fields.get("code")).trim().toUpperCase(),
      brand: String(fields.get("brand")).trim(),
      name: String(fields.get("name")).trim(),
      size: String(fields.get("size")).trim(),
      type: String(fields.get("type")),
      price: Number(fields.get("price")),
      durability: Number(fields.get("durability")),
      comfort: Number(fields.get("comfort")),
      grip: Number(fields.get("grip")),
      stock: Number(fields.get("stock")),
      active: true
    };
    if (!product.code || !product.brand || !product.name || !product.size || product.price < 1 ||
        ![product.durability, product.comfort, product.grip].every(value => Number.isInteger(value) && value >= 1 && value <= 5) ||
        !Number.isInteger(product.stock) || product.stock < 0) {
      showToast("Periksa kembali nilai produk yang dimasukkan.", true);
      return;
    }
    const exists = state.products.some(item => item.code === product.code);
    if (exists) {
      await apiRequest("product", { method: "PATCH", query: { code: product.code }, body: product });
    } else {
      await apiRequest("products", { method: "POST", body: product });
    }
    closeModal();
    await refreshProducts();
    showToast(exists ? "Data ban berhasil diperbarui." : "Data ban berhasil ditambahkan.");
  }

  async function toggleProduct(code) {
    const product = state.products.find(item => item.code === code);
    if (!product || !state.session || state.session.role !== "admin") return;
    await apiRequest("product", {
      method: "PATCH",
      query: { code },
      body: { active: !product.active }
    });
    await refreshProducts();
    showToast(`Produk ${product.active ? "dinonaktifkan" : "diaktifkan"}.`);
  }

  async function login() {
    const username = $("#loginUser").value.trim();
    const password = $("#loginPass").value;
    const result = await apiRequest("login", { method: "POST", body: { username, password } });
    state.csrf = result.csrf;
    $("#loginMsg").textContent = "";
    setRole(result.user);
    await refreshProducts();
    showToast(`Berhasil masuk sebagai ${result.user.role === "admin" ? "admin" : "pengguna"}.`);
    openTab("beranda");
  }

  async function registerAccount() {
    const form = $("#registerForm");
    if (!form.reportValidity()) return;
    const password = $("#registerPass").value;
    if (password !== $("#registerConfirm").value) {
      $("#registerMsg").textContent = "Kata sandi dan konfirmasi tidak sama.";
      return;
    }

    const result = await apiRequest("register", {
      method: "POST",
      body: {
        name: $("#registerName").value.trim(),
        username: $("#registerUser").value.trim(),
        password
      }
    });
    state.csrf = result.csrf;
    $("#registerMsg").textContent = "";
    setRole(result.user);
    await refreshProducts();
    showToast("Akun berhasil dibuat.");
    openTab("beranda");
  }

  async function logout() {
    const result = await apiRequest("logout", { method: "POST", body: {} });
    state.csrf = result.csrf;
    setRole(null);
    await refreshProducts();
    showToast("Anda sudah keluar.");
    openTab("beranda");
  }

  document.addEventListener("click", event => {
    const target = event.target.closest("button");
    if (!target) {
      if (event.target.classList.contains("modal-backdrop")) closeModal();
      return;
    }
    if (target.id === "menuBtn") {
      const panel = $("#menuPanel");
      panel.hidden = !panel.hidden;
      target.setAttribute("aria-expanded", String(!panel.hidden));
      return;
    }
    if (target.dataset.tab) { openTab(target.dataset.tab); return; }
    if (target.id === "showRegister") {
      $("#loginCard").hidden = true;
      $("#registerCard").hidden = false;
      $("#registerName").focus();
      return;
    }
    if (target.id === "backToLogin") {
      $("#registerCard").hidden = true;
      $("#loginCard").hidden = false;
      $("#loginUser").focus();
      return;
    }
    if (target.matches("[data-logout]")) { logout().catch(error => showToast(error.message, true)); return; }
    if (target.id === "loginBtn") { login().catch(error => { $("#loginMsg").textContent = error.message; }); return; }
    if (target.id === "registerBtn") { registerAccount().catch(error => { $("#registerMsg").textContent = error.message; }); return; }
    if (target.id === "btnCalc") { calculateRecommendations(); if (state.view === "saw") renderSaw(); return; }
    if (target.hasAttribute("data-profile-reset")) {
      state.weights = { ...profiles[$('input[name="profile"]:checked').value] };
      store(STORAGE.weights, state.weights);
      renderWeights();
      if (state.ranked.length) calculateRecommendations();
      return;
    }
    if (target.hasAttribute("data-new")) { productForm(null); return; }
    if (target.dataset.page) { state.catalogPage = Number(target.dataset.page); renderCatalog(); return; }
    if (target.dataset.productView) { showProduct(target.dataset.productView); return; }
    if (target.dataset.cartAdd) { addToCart(target.dataset.cartAdd); return; }
    if (target.dataset.productEdit) {
      const product = state.products.find(item => item.code === target.dataset.productEdit);
      if (product && state.session && state.session.role === "admin") productForm(product);
      return;
    }
    if (target.dataset.productToggle) {
      toggleProduct(target.dataset.productToggle).catch(error => showToast(error.message, true));
      return;
    }
    if (target.dataset.outlet) {
      state.selectedOutlet = Number(target.dataset.outlet);
      renderOutlets();
      return;
    }
    if (target.dataset.qty) { changeQuantity(target.dataset.code, Number(target.dataset.qty)); return; }
    if (target.dataset.cartRemove) {
      state.cart = state.cart.filter(item => item.code !== target.dataset.cartRemove);
      store(STORAGE.cart, state.cart);
      renderCart();
      showToast("Ban dihapus dari transaksi.");
      return;
    }
    if (target.hasAttribute("data-checkout")) { completeCheckout().catch(error => showToast(error.message, true)); return; }
    if (target.hasAttribute("data-close")) { closeModal(); return; }
    if (target.dataset.modalAction === "close") { closeModal(); return; }
    if (target.dataset.modalAction === "save-product") { saveProduct().catch(error => showToast(error.message, true)); return; }
    if (target.dataset.modalAction && target.dataset.modalAction.startsWith("add:")) {
      const code = target.dataset.modalAction.slice(4);
      closeModal();
      addToCart(code);
    }
  });

  document.addEventListener("input", event => {
    if (event.target.id === "catSearch") { state.catalogPage = 1; renderCatalog(); return; }
    if (event.target.dataset.weight) {
      state.weights[event.target.dataset.weight] = Number(event.target.value);
      state.weights = normalizeWeights(state.weights);
      store(STORAGE.weights, state.weights);
      renderWeights();
      if (state.ranked.length) calculateRecommendations();
      if (state.view === "saw") renderSaw();
    }
  });

  ["cat-brand", "cat-size", "cat-type", "cat-status"].forEach(id => {
    $(`#${id}`).addEventListener("change", () => { state.catalogPage = 1; renderCatalog(); });
  });
  $("#f-size").addEventListener("change", () => { clearRecommendations("Ukuran ban berubah. Hitung ulang rekomendasi untuk membandingkan produk yang sesuai."); if (state.view === "saw") renderSaw(); });
  $("#f-budget").addEventListener("change", () => { clearRecommendations("Anggaran berubah. Hitung ulang rekomendasi untuk melihat pilihan terbaru."); if (state.view === "saw") renderSaw(); });
  $$('input[name="type"], input[name="profile"]').forEach(input => input.addEventListener("change", () => {
    if (input.name === "profile") {
      state.weights = { ...profiles[input.value] };
      store(STORAGE.weights, state.weights);
      renderWeights();
    }
    clearRecommendations(input.name === "type" ? "Tipe ban berubah. Hitung ulang rekomendasi untuk melihat pilihan terbaru." : "Profil berkendara berubah. Hitung ulang rekomendasi dengan bobot yang baru.");
    if (state.view === "saw") renderSaw();
  }));
  $("#loginPass").addEventListener("keydown", event => { if (event.key === "Enter") login().catch(error => { $("#loginMsg").textContent = error.message; }); });
  $("#loginUser").addEventListener("keydown", event => { if (event.key === "Enter") $("#loginPass").focus(); });
  $("#modal").addEventListener("keydown", event => { if (event.key === "Escape") closeModal(); });

  populateConsultOptions();
  renderCatalog();
  renderWeights();
  openTab("beranda");
  initializeBackend();
})();
