/* StokPintar Neural — mesin data di browser.
 * - Dataset Kaggle (data/retail_store_inventory.csv) + data yang diinput pengguna (disimpan di localStorage).
 * - Stok aktual, stok minimum, barang masuk/keluar.
 * - Peramalan permintaan XGBoost (web/demand_xgb.json) dijalankan di browser, rekursif seperti forecasting.py.
 * Semua data input hanya tersimpan di browser pengguna masing-masing. */
window.SP = (function () {
  'use strict';
  const KEY = 'stokpintar_neural_v1';
  // versi file (dari ?v=... di index.html) supaya browser tidak mencampur file lama & baru
  const VER = (document.currentScript && new URL(document.currentScript.src).searchParams.get('v')) || '';
  const withV = u => VER ? `${u}?v=${VER}` : u;
  const DAY = 86400000;
  const toDay = s => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / DAY;
  const toStr = d => new Date(d * DAY).toISOString().slice(0, 10);
  const sum = a => a.reduce((x, y) => x + y, 0);
  const mean = a => a.length ? sum(a) / a.length : 0;
  const now = () => { const t = new Date(), p = n => String(n).padStart(2, '0'); return `${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())} ${p(t.getHours())}:${p(t.getMinutes())}`; };

  let BASE = [], HEADER = '', MODEL = null, EVAL = null, REPORT = null;
  let U = null;                 // data pengguna
  let MERGED = null, SERIES = null, CATALOG = null;

  // ------------------------------------------------------------ penyimpanan
  function emptyUser() { return { sales: [], products: [], stock: {}, movements: [], imports: [], nextId: 1 }; }
  function loadUser() {
    try { U = JSON.parse(localStorage.getItem(KEY)); } catch (e) { U = null; }
    if (!U || !Array.isArray(U.sales)) U = emptyUser();
    for (const k of ['products', 'movements', 'imports']) if (!Array.isArray(U[k])) U[k] = [];
    if (!U.stock || typeof U.stock !== 'object') U.stock = {};
  }
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(U)); return true; } catch (e) { return false; }
  }
  function changed() { MERGED = SERIES = CATALOG = null; save(); }

  // ----------------------------------------------------------------- muat
  async function load(base = '') {
    const [csv, model, ev, rep] = await Promise.all([
      fetch(withV(base + 'data/retail_store_inventory.csv')).then(r => r.text()),
      fetch(withV(base + 'web/demand_xgb.json')).then(r => r.json()),
      fetch(withV(base + 'web/evaluation.json')).then(r => r.json()),
      fetch(withV(base + 'web/report.json')).then(r => r.json()),
    ]);
    const lines = csv.replace(/^﻿/, '').split(/\r?\n/).filter(Boolean);
    HEADER = lines[0];
    const cols = lines[0].split(','), ix = n => cols.indexOf(n);
    const I = { d: ix('Date'), s: ix('Store ID'), p: ix('Product ID'), c: ix('Category'), r: ix('Region'), inv: ix('Inventory Level'),
      sold: ix('Units Sold'), ord: ix('Units Ordered'), price: ix('Price'), disc: ix('Discount'), w: ix('Weather Condition'),
      promo: ix('Holiday/Promotion'), season: ix('Seasonality') };
    BASE = lines.slice(1).map(l => {
      const c = l.split(',');
      return { date: c[I.d], store: c[I.s], product: c[I.p], category: c[I.c], region: c[I.r], inv: +c[I.inv], sold: +c[I.sold],
        ordered: +c[I.ord], price: +c[I.price], discount: +c[I.disc], weather: c[I.w], promo: +c[I.promo], season: c[I.season], src: 'dataset' };
    });
    MODEL = model; EVAL = ev; REPORT = rep;
    loadUser();
  }

  // ----------------------------------------------- data gabungan & indeks
  const keyOf = (d, s, p) => `${d}|${s}|${p}`;
  function merged() {
    if (MERGED) return MERGED;
    const map = new Map();
    for (const r of BASE) map.set(keyOf(r.date, r.store, r.product), r);
    for (const u of U.sales) {
      const k = keyOf(u.date, u.store, u.product), b = map.get(k);
      // input pengguna untuk tanggal/toko/produk yang sama menggantikan angka penjualan dataset
      map.set(k, b ? { ...b, sold: u.sold, price: u.price || b.price, src: u.src, id: u.id, imp: u.imp }
                   : { date: u.date, store: u.store, product: u.product, category: productInfo(u.product).category, region: '-',
                       inv: null, sold: u.sold, ordered: null, price: u.price || 0, discount: null, weather: '-', promo: null, season: '-',
                       src: u.src, id: u.id, imp: u.imp });
    }
    MERGED = [...map.values()].sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : a.store.localeCompare(b.store) || a.product.localeCompare(b.product));
    return MERGED;
  }
  function series(store, product) {
    if (!SERIES) {
      SERIES = new Map();
      for (const r of merged()) { const k = `${r.store}|${r.product}`; if (!SERIES.has(k)) SERIES.set(k, []); SERIES.get(k).push(r); }
    }
    return SERIES.get(`${store}|${product}`) || [];
  }
  const stores = () => [...new Set(BASE.map(r => r.store))].sort();
  function catalog() {
    if (CATALOG) return CATALOG;
    const agg = new Map();
    for (const r of merged()) {
      let a = agg.get(r.product);
      if (!a) agg.set(r.product, a = { id: r.product, cats: {}, sold: 0, priceSum: 0, priceN: 0 });
      a.sold += r.sold; if (r.price) { a.priceSum += r.price; a.priceN++; }
      if (r.category) a.cats[r.category] = (a.cats[r.category] || 0) + 1;
    }
    const custom = new Map(U.products.map(p => [p.id, p]));
    const ids = [...new Set([...agg.keys(), ...custom.keys()])].sort();
    CATALOG = ids.map(id => {
      const a = agg.get(id), c = custom.get(id);
      const cat = c ? c.category : Object.entries(a.cats).sort((x, y) => y[1] - x[1])[0][0];
      return { id, name: c ? c.name : id, category: cat, price: a && a.priceN ? a.priceSum / a.priceN : (c ? c.price : 0),
        sold: a ? a.sold : 0, custom: !!c, isNew: !!c && !(id in MODEL.product_codes) };
    });
    return CATALOG;
  }
  function productInfo(id) {
    const c = U.products.find(p => p.id === id);
    if (c) return c;
    return { id, name: id, category: (BASE.find(r => r.product === id) || {}).category || '-' };
  }
  const products = () => catalog().map(p => p.id);
  const lastDate = () => merged()[merged().length - 1].date;

  // ------------------------------------------------------------------- stok
  function avgDaily(store, product, days = 28) {
    const s = series(store, product).slice(-days);
    return s.length ? mean(s.map(r => r.sold)) : 0;
  }
  function stockOf(store, product) {
    const k = `${store}|${product}`, u = U.stock[k];
    if (u) return { ...u, store, product, custom: true };
    const s = series(store, product), last = [...s].reverse().find(r => r.inv !== null && r.inv !== undefined);
    const avg = avgDaily(store, product);
    // default: snapshot dataset terakhir; minimum = rata-rata penjualan 1 hari (bisa diubah)
    return { actual: last ? last.inv : 0, min: Math.ceil(avg), lead: 3, updated: last ? `snapshot ${last.date}` : '-', store, product, custom: false };
  }
  function stockStatus(st) {
    const avg = avgDaily(st.store, st.product);
    const cover = avg > 0 ? st.actual / avg : null;
    let level = 'aman';
    if (st.actual <= st.min && (st.min > 0 || avg > 0)) level = 'kritis';
    else if (st.actual <= st.min * 2 || (cover !== null && cover < st.lead)) level = 'menipis';
    return { ...st, avg, cover, level };
  }
  function allStock(store) {
    const out = [];
    for (const s of store && store !== 'all' ? [store] : stores())
      for (const p of products()) {
        // lewati produk yang belum pernah dijual di toko ini dan stoknya belum diatur
        if (!series(s, p).length && !U.stock[`${s}|${p}`]) continue;
        out.push(stockStatus(stockOf(s, p)));
      }
    return out;
  }
  function setStock(store, product, { actual, min, lead }, note = 'Penyesuaian stok') {
    const before = stockOf(store, product);
    U.stock[`${store}|${product}`] = { actual: Math.max(0, +actual), min: Math.max(0, +min), lead: Math.max(0, parseInt(lead, 10) || 0), updated: now() };
    if (+actual !== before.actual)
      U.movements.push({ id: U.nextId++, time: now(), date: lastDate(), store, product, type: 'adjust', qty: +actual - before.actual, before: before.actual, after: +actual, note });
    changed();
  }
  function move(store, product, type, qty, date, note) {
    const st = stockOf(store, product), q = Math.abs(+qty);
    const after = type === 'in' ? st.actual + q : Math.max(0, st.actual - q);
    U.stock[`${store}|${product}`] = { actual: after, min: st.min, lead: st.lead, updated: now() };
    const m = { id: U.nextId++, time: now(), date, store, product, type, qty: after - st.actual, before: st.actual, after, note: note || '' };
    U.movements.push(m);
    changed();
    return m;
  }
  function undoMove(id) {
    const i = U.movements.findIndex(m => m.id === id);
    if (i < 0) return false;
    const m = U.movements[i], st = stockOf(m.store, m.product);
    U.stock[`${m.store}|${m.product}`] = { actual: Math.max(0, st.actual - m.qty), min: st.min, lead: st.lead, updated: now() };
    U.movements.splice(i, 1);
    if (m.saleId) U.sales = U.sales.filter(s => s.id !== m.saleId);
    changed();
    return true;
  }

  // ------------------------------------------------------- penjualan & produk
  function addSale({ date, store, product, sold, price, reduce }, src = 'manual', imp = null) {
    const s = { id: U.nextId++, date, store, product, sold: +sold, price: +price || 0, src, imp };
    U.sales = U.sales.filter(x => !(x.date === date && x.store === store && x.product === product));
    U.sales.push(s);
    if (reduce) {
      const m = move(store, product, 'sale', sold, date, 'Penjualan');
      m.saleId = s.id;
    }
    changed();
    return s;
  }
  function deleteSale(id) {
    const s = U.sales.find(x => x.id === id);
    if (!s) return null;
    U.sales = U.sales.filter(x => x.id !== id);
    const m = U.movements.find(x => x.saleId === id);
    if (m) undoMove(m.id);
    changed();
    return s;
  }
  function restoreSale(s) { U.sales.push(s); changed(); }
  function addProduct({ name, category, price }) {
    const ids = products().map(p => +p.slice(1)).filter(Number.isFinite);
    const id = 'P' + String(Math.max(0, ...ids) + 1).padStart(4, '0');
    U.products.push({ id, name: name.trim() || id, category: category || 'Lainnya', price: +price || 0 });
    changed();
    return id;
  }
  function parseCsv(text, fileName) {
    const lines = text.replace(/^﻿/, '').split(/\r?\n/).filter(l => l.trim());
    if (lines.length < 2) return { error: 'File CSV kosong.' };
    const sep = lines[0].split(';').length > lines[0].split(',').length ? ';' : ',';
    const head = lines[0].split(sep).map(h => h.trim().toLowerCase().replace(/^"|"$/g, ''));
    const find = names => head.findIndex(h => names.includes(h));
    const ci = { d: find(['tanggal', 'date', 'tgl']), s: find(['toko', 'store', 'store id', 'store_id']),
      p: find(['produk', 'product', 'product id', 'product_id', 'sku']), q: find(['jumlah', 'terjual', 'units sold', 'units_sold', 'qty', 'quantity']),
      price: find(['harga', 'price']) };
    if (ci.d < 0 || ci.q < 0 || ci.p < 0) return { error: "CSV wajib punya kolom 'tanggal', 'produk', dan 'jumlah' (opsional: 'toko', 'harga')." };
    const imp = { id: U.nextId++, file: fileName, time: now(), ok: 0, bad: 0, badLines: [], from: null, to: null };
    const known = new Set(stores());
    lines.slice(1).forEach((line, i) => {
      const c = line.split(sep).map(x => x.trim().replace(/^"|"$/g, ''));
      let d = c[ci.d] || '';
      const m = d.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
      if (m) d = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
      const store = ci.s >= 0 ? c[ci.s] : 'S001', product = c[ci.p], q = Number(c[ci.q]);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(toDay(d)) || !(q >= 0) || !product || !known.has(store)) {
        imp.bad++; if (imp.badLines.length < 5) imp.badLines.push(i + 2); return;
      }
      if (!products().includes(product) && !U.products.some(p => p.id === product)) U.products.push({ id: product, name: product, category: 'Lainnya', price: 0 });
      addSale({ date: d, store, product, sold: q, price: ci.price >= 0 ? Number(c[ci.price]) || 0 : 0 }, 'csv', imp.id);
      imp.ok++;
      if (!imp.from || d < imp.from) imp.from = d;
      if (!imp.to || d > imp.to) imp.to = d;
    });
    U.imports.push(imp);
    changed();
    return imp;
  }
  function undoImport(id) {
    const n = U.sales.filter(s => s.imp === id).length;
    U.sales = U.sales.filter(s => s.imp !== id);
    U.imports = U.imports.filter(i => i.id !== id);
    changed();
    return n;
  }
  function resetAll() { U = emptyUser(); changed(); }
  function exportCsv(rows) {
    const out = ['Date,Store ID,Product ID,Category,Inventory Level,Units Sold,Units Ordered,Price,Discount,Holiday/Promotion,Seasonality,Source'];
    for (const r of rows) out.push([r.date, r.store, r.product, r.category, r.inv ?? '', r.sold, r.ordered ?? '', r.price, r.discount ?? '', r.promo ?? '', r.season, r.src].join(','));
    return '﻿' + out.join('\n') + '\n';
  }

  // ------------------------------------------------- peramalan XGBoost
  function predictTree(node, x) {
    while (node.l === undefined) {
      const v = x[node.f];
      node = (Number.isNaN(v) ? node.m : Math.fround(v) < Math.fround(node.t)) ? node.y : node.n;
    }
    return node.l;
  }
  const predict = x => MODEL.base_score + sum(MODEL.trees.map(t => predictTree(t, x)));
  function std1(a) { const m = mean(a); return a.length > 1 ? Math.sqrt(sum(a.map(v => (v - m) ** 2)) / (a.length - 1)) : 0; }
  function features(hist, day, sc, pc) {
    let v = hist;
    if (v.length < 28) { const pad = v.length ? mean(v) : 0; v = [...Array(28 - v.length).fill(pad), ...v]; }
    const d = new Date(day * DAY), doy = Math.round((day - Date.UTC(d.getUTCFullYear(), 0, 1) / DAY)) + 1, month = d.getUTCMonth() + 1;
    const f = { lag_1: v[v.length - 1], lag_7: v[v.length - 7], lag_14: v[v.length - 14], lag_28: v[v.length - 28],
      dow: (d.getUTCDay() + 6) % 7, month, doy_sin: Math.sin(2 * Math.PI * doy / 365.25), doy_cos: Math.cos(2 * Math.PI * doy / 365.25),
      month_sin: Math.sin(2 * Math.PI * month / 12), month_cos: Math.cos(2 * Math.PI * month / 12), store_code: sc, product_code: pc };
    for (const w of [7, 14, 28]) { const t = v.slice(-w); f[`rollmean_${w}`] = mean(t); f[`rollstd_${w}`] = std1(t); }
    return MODEL.features.map(k => f[k]);
  }
  function forecast(store, product, horizon) {
    const s = series(store, product);
    if (s.length < 7) throw new Error(`Riwayat ${product} di ${store} baru ${s.length} hari. Minimal 7 hari penjualan untuk prediksi.`);
    const sc = MODEL.store_codes[store] ?? -1, pc = MODEL.product_codes[product] ?? -1;
    const hist = s.map(r => r.sold), last = toDay(s[s.length - 1].date), preds = [];
    let rmse = MODEL.residual_rmse;
    if (pc === -1) {
      // Produk baru belum dikenal model XGBoost -> pakai rata-rata 28 hari terakhir produk itu sendiri.
      const w = hist.slice(-28), m = mean(w);
      rmse = Math.max(std1(w), 1);
      for (let k = 1; k <= horizon; k++)
        preds.push({ date: toStr(last + k), demand: Math.round(m * 100) / 100, lower: Math.max(0, Math.round((m - 1.28 * rmse) * 100) / 100), upper: Math.round((m + 1.28 * rmse) * 100) / 100 });
      return { store, product, asOf: s[s.length - 1].date, history: s.slice(-45).map(r => ({ date: r.date, demand: r.sold })), predictions: preds,
        total: sum(preds.map(p => p.demand)), avg: m, rmse, newProduct: true, method: 'Rata-rata 28 hari (produk baru)' };
    }
    for (let k = 1; k <= horizon; k++) {
      const p = Math.max(0, predict(features(hist, last + k, sc, pc)));
      hist.push(p);
      preds.push({ date: toStr(last + k), demand: Math.round(p * 100) / 100, lower: Math.max(0, Math.round((p - 1.28 * rmse) * 100) / 100), upper: Math.round((p + 1.28 * rmse) * 100) / 100 });
    }
    return { store, product, asOf: s[s.length - 1].date, history: s.slice(-45).map(r => ({ date: r.date, demand: r.sold })), predictions: preds,
      total: sum(preds.map(p => p.demand)), avg: mean(preds.map(p => p.demand)), rmse, newProduct: false, method: 'XGBoost' };
  }
  // ---------------------------------------- estimasi stok (StokPintar Robust)
  // Model yang sama dengan stock_physics.py: unit terjual tidak mungkin melebihi stok, rasio terjual/stok merata,
  // sehingga p(stok = x | terjual = s) ∝ 1/x untuk max(s, stok_min) <= x <= stok_maks.
  // Prediksi = 90% nilai harapan + 10% median. Rentang stok dipelajari dari riwayat toko×produk itu.
  // Model ini mengalahkan regresi linear jurnal (MURAKOM 2026) di MAPE, MAD, MSE dan R² (lihat evaluate_robustness.py).
  const W_MEDIAN = 0.10;
  function estimateStock(store, product, sold) {
    const inv = series(store, product).map(r => r.inv).filter(v => v !== null && v !== undefined);
    if (inv.length < 30) return null;
    const lo = Math.floor(Math.min(...inv)), hi = Math.ceil(Math.max(...inv));
    const start = Math.min(Math.max(Math.ceil(Math.max(+sold, lo)), lo), hi);
    let wsum = 0; for (let x = start; x <= hi; x++) wsum += 1 / x;
    const meanV = (hi - start + 1) / wsum;
    let acc = 0, median = hi;
    for (let x = start; x <= hi; x++) { acc += 1 / x; if (acc >= wsum / 2) { median = x; break; } }
    return { value: (1 - W_MEDIAN) * meanV + W_MEDIAN * median, lo, hi };
  }
  function plan({ store, product, lead, review, service, current, inbound }) {
    const f = forecast(store, product, Math.min(90, Math.max(7, lead)));
    const z = { 90: 1.282, 95: 1.645, 98: 2.054, 99: 2.326 }[service] || 1.645;
    const safety = z * f.rmse * Math.sqrt(lead), md = f.avg;
    const rop = md * lead + safety, target = md * (lead + review) + safety, avail = current + inbound;
    return { forecast: f, safety, rop, target, avail, md, order: Math.max(0, Math.ceil(target - avail)),
      status: avail <= rop ? 'REORDER' : avail <= target ? 'WATCH' : 'HEALTHY', lead, review };
  }

  return {
    load, toDay, toStr, sum, mean, now,
    get user() { return U; }, get report() { return REPORT; }, get evaluation() { return EVAL; }, get header() { return HEADER; },
    merged, series, stores, products, catalog, productInfo, lastDate, avgDaily,
    stockOf, stockStatus, allStock, setStock, move, undoMove,
    addSale, deleteSale, restoreSale, addProduct, parseCsv, undoImport, resetAll, exportCsv,
    forecast, plan, save, estimateStock,
  };
})();
