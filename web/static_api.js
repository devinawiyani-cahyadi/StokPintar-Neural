/* StokPintar Neural — versi statis (GitHub Pages).
 * Menggantikan server Python: setiap panggilan fetch('/api/...') dari static/app.js
 * dijawab langsung di browser memakai data CSV + hasil build_static.py.
 * Logika tiap endpoint mengikuti app.py. */
(function () {
  'use strict';
  const BASE = new URL('.', document.currentScript.src.replace(/web\/static_api\.js.*$/, '')).href;
  let READY = null, DF = null, RAW = null, HEADER = null, PRE = null, XGB = null;

  // ------------------------------------------------------------- muat data
  function parseCsv(text) {
    const lines = text.replace(/^﻿/, '').split(/\r?\n/).filter(l => l.length);
    HEADER = lines[0];
    const cols = lines[0].split(',');
    const num = new Set(['Inventory Level', 'Units Sold', 'Units Ordered', 'Demand Forecast', 'Price', 'Discount', 'Holiday/Promotion', 'Competitor Pricing']);
    const rows = [];
    for (let i = 1; i < lines.length; i++) {
      const c = lines[i].split(','), r = { _line: lines[i] };
      cols.forEach((k, j) => { r[k] = num.has(k) ? Number(c[j]) : c[j]; });
      rows.push(r);
    }
    // urut sama seperti read_dataset(): Date, Store ID, Product ID
    rows.sort((a, b) => a.Date.localeCompare(b.Date) || a['Store ID'].localeCompare(b['Store ID']) || a['Product ID'].localeCompare(b['Product ID']));
    return rows;
  }
  function load() {
    if (!READY) READY = Promise.all([
      fetch(BASE + 'data/retail_store_inventory.csv').then(r => r.text()),
      fetch(BASE + 'web/precomputed.json').then(r => r.json()),
      fetch(BASE + 'web/paper_xgb.json').then(r => r.json()),
    ]).then(([csv, pre, xgb]) => { DF = parseCsv(csv); RAW = DF; PRE = pre; XGB = xgb; });
    return READY;
  }

  // --------------------------------------------------------------- utilitas
  const uniq = (a) => [...new Set(a)].sort();
  const round = (v, d = 0) => { const f = 10 ** d; return Math.round(v * f) / f; };
  const sum = (a) => a.reduce((x, y) => x + y, 0);
  const mean = (a) => a.length ? sum(a) / a.length : 0;
  const int = (v, def) => { const n = parseInt(v ?? def, 10); return Number.isNaN(n) ? parseInt(def, 10) : n; };
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  class ApiError extends Error { constructor(msg, status) { super(msg); this.status = status; } }
  function selected(q) {
    let d = DF; const store = q.get('store'), product = q.get('product');
    if (store && store !== 'all') d = d.filter(r => r['Store ID'] === store);
    if (product && product !== 'all') d = d.filter(r => r['Product ID'] === product);
    return { d, store, product };
  }
  const skuRows = (st, pr) => DF.filter(r => r['Store ID'] === st && r['Product ID'] === pr);
  function groupSum(key) {
    const m = new Map(); for (const r of DF) m.set(r[key], (m.get(r[key]) || 0) + r['Units Sold']);
    return [...m.entries()].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value);
  }

  // -------------------------------------------------------------- endpoint
  function meta() {
    return {
      dataset: PRE.report.dataset,
      stores: uniq(DF.map(r => r['Store ID'])), products: uniq(DF.map(r => r['Product ID'])),
      categories: uniq(DF.map(r => r.Category)), regions: uniq(DF.map(r => r.Region)),
      weather: uniq(DF.map(r => r['Weather Condition'])),
      average_daily_units_sold: round(mean(DF.map(r => r['Units Sold'])), 2),
      average_inventory: round(mean(DF.map(r => r['Inventory Level'])), 2),
      total_units_sold: sum(DF.map(r => r['Units Sold'])),
      demand_metrics: PRE.report.demand_forecast,
    };
  }
  function overview(q) {
    let { d, store, product } = selected(q);
    const days = clamp(int(q.get('days'), '90'), 7, 731);
    if (!store || store === 'all') d = d.filter(r => r['Store ID'] === uniq(DF.map(x => x['Store ID']))[0]);
    if (!product || product === 'all') d = d.filter(r => r['Product ID'] === uniq(DF.map(x => x['Product ID']))[0]);
    const chart = d.slice(-days);
    return {
      kpis: {
        records: DF.length, stores: uniq(DF.map(r => r['Store ID'])).length, products: uniq(DF.map(r => r['Product ID'])).length,
        units_sold: sum(DF.map(r => r['Units Sold'])), avg_daily_sales: round(mean(DF.map(r => r['Units Sold'])), 1),
        avg_inventory: round(mean(DF.map(r => r['Inventory Level'])), 1),
      },
      chart: chart.map(r => ({ date: r.Date, sales: r['Units Sold'], inventory: r['Inventory Level'] })),
      top_products: groupSum('Product ID').slice(0, 6),
      stores: groupSum('Store ID'),
      selection: { store: store || 'all', product: product || 'all', days },
    };
  }
  function snapshot(q) {
    const sku = skuRows(q.get('store') || 'S001', q.get('product') || 'P0009');
    if (!sku.length) throw new ApiError('SKU tidak ditemukan', 404);
    const r = sku[sku.length - 1];
    return { date: r.Date, inventory: r['Inventory Level'], units_ordered: r['Units Ordered'] };
  }
  function forecast(q) {
    const st = q.get('store') || 'S001', pr = q.get('product') || 'P0009';
    const horizon = clamp(int(q.get('horizon'), '30'), 7, 90);
    const f = PRE.forecasts[`${st}|${pr}`];
    if (!f) throw new ApiError('Toko atau produk tidak ditemukan di dataset.', 500);
    const preds = f.predictions.slice(0, horizon);
    return {
      store_id: st, product_id: pr, as_of: f.as_of,
      history: skuRows(st, pr).slice(-45).map(r => ({ date: r.Date, demand: r['Units Sold'] })),
      predictions: preds,
      total_demand: round(sum(preds.map(p => p.demand)), 2),
      average_daily_demand: round(mean(preds.map(p => p.demand)), 2),
      demand_rmse: round(PRE.residual_rmse, 2),
    };
  }
  function planner(q) {
    const f = forecast(q);
    const lead = clamp(int(q.get('lead_time'), '7'), 1, 60), review = clamp(int(q.get('review_period'), '7'), 1, 60);
    const service = q.get('service') || '95';
    const z = { 90: 1.282, 95: 1.645, 98: 2.054, 99: 2.326 }[service] || 1.645;
    const sku = skuRows(f.store_id, f.product_id), latest = sku[sku.length - 1];
    const num = (k, def) => { const v = q.get(k); const n = Number(v === null ? def : v); if (v === '' || Number.isNaN(n)) throw new ApiError(`Nilai ${k} tidak valid.`, 500); return n; };
    const cur = num('current_stock', latest['Inventory Level']), inbound = num('inbound', latest['Units Ordered']);
    const md = f.average_daily_demand, safety = z * PRE.residual_rmse * Math.sqrt(lead);
    const rop = md * lead + safety, target = md * (lead + review) + safety, avail = cur + inbound;
    return {
      store_id: f.store_id, product_id: f.product_id, as_of: f.as_of,
      current_stock: round(cur, 1), inbound: round(inbound, 1), available: round(avail, 1),
      mean_daily_demand: round(md, 2), lead_time: lead, review_period: review, service_level: service,
      safety_stock: round(safety, 1), reorder_point: round(rop, 1), target_stock: round(target, 1),
      recommended_order: Math.max(0, Math.ceil(target - avail)),
      status: avail <= rop ? 'REORDER' : (avail <= target ? 'WATCH' : 'HEALTHY'),
      forecast_total: f.total_demand,
      note: 'Stok awal dan inbound default berasal dari snapshot dataset terakhir (2024-01-01). Ganti nilainya dengan stok aktual sebelum mengambil keputusan.',
    };
  }
  const COLS = ['Date', 'Store ID', 'Product ID', 'Category', 'Inventory Level', 'Units Sold', 'Units Ordered', 'Price', 'Discount', 'Holiday/Promotion', 'Seasonality'];
  function filtered(q) {
    let { d } = selected(q);
    const term = (q.get('search') || '').trim().toLowerCase();
    if (term) d = d.filter(r => r._line.toLowerCase().includes(term));
    return d;
  }
  function data(q) {
    const d = filtered(q).slice().reverse();   // terbaru dulu
    const page = Math.max(1, int(q.get('page'), '1')), size = clamp(int(q.get('page_size'), '15'), 10, 100);
    const rows = d.slice((page - 1) * size, page * size).map(r => Object.fromEntries(COLS.map(c => [c, r[c]])));
    return { columns: COLS, rows, total: d.length, page, page_size: size, pages: Math.max(1, Math.ceil(d.length / size)) };
  }
  function predictTree(node, x) {
    while (node.l === undefined) {
      const v = x[node.f];
      node = (Number.isNaN(v) ? node.m : Math.fround(v) < Math.fround(node.t)) ? node.y : node.n;
    }
    return node.l;
  }
  // StokPintar Robust (stock_physics.py): p(stok=x | terjual=s) ∝ 1/x untuk max(s,lo) <= x <= hi
  // prediksi = (1-w)·nilai harapan + w·median
  function robustEstimate(s, rm) {
    const start = Math.min(Math.max(Math.ceil(Math.max(s, rm.lo)), rm.lo), rm.hi);
    let wsum = 0; for (let x = start; x <= rm.hi; x++) wsum += 1 / x;
    const meanV = (rm.hi - start + 1) / wsum;
    let acc = 0, median = rm.hi;
    for (let x = start; x <= rm.hi; x++) { acc += 1 / x; if (acc >= wsum / 2) { median = x; break; } }
    return (1 - rm.w_median) * meanV + rm.w_median * median;
  }
  function estimate(q) {
    const season = int(q.get('season'), '1'), promo = int(q.get('promo'), '0'), units = Number(q.get('units_sold') ?? 100);
    if (![1, 2, 3, 4].includes(season) || ![0, 1].includes(promo) || !(units >= 0)) throw new ApiError('Input tidak valid.', 400);
    const rm = PRE.report.paper_benchmark.robust_model;
    if (q.get('model') === 'robust' && rm) return { estimated_inventory: round(robustEstimate(units, rm), 2), model: 'StokPintar Robust', scope: 'Research subset S001/P0009' };
    const x = [season, promo, units];
    const y = XGB.base_score + sum(XGB.trees.map(t => predictTree(t, x)));
    return { estimated_inventory: round(y, 2), model: 'XGBoost', scope: 'Research subset S001/P0009' };
  }
  const ROUTES = {
    '/api/health': () => ({ ok: true, dataset_rows: DF.length }), '/api/meta': meta, '/api/overview': overview,
    '/api/snapshot': snapshot, '/api/forecast': forecast, '/api/planner': planner,
    '/api/benchmark': () => PRE.report.paper_benchmark, '/api/data': data, '/api/estimate-stock': estimate,
  };

  // ------------------------------------------------- ganti fetch untuk /api/
  const realFetch = window.fetch.bind(window);
  window.fetch = async function (input, init) {
    const url = typeof input === 'string' ? input : input.url;
    const u = new URL(url, location.href);
    const path = u.pathname.replace(/^.*?(\/api\/)/, '/api/');
    if (!/\/api\//.test(u.pathname)) return realFetch(input, init);
    await load();
    const handler = ROUTES[path];
    let status = 200, body;
    try { if (!handler) throw new ApiError('Endpoint tidak ditemukan.', 404); body = handler(u.searchParams); }
    catch (e) { status = e.status || 500; body = { error: e.message }; }
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  };

  // ---------------------------------------- tombol Export: buat CSV di browser
  document.addEventListener('click', async (e) => {
    const a = e.target.closest && e.target.closest('#export-link');
    if (!a) return;
    e.preventDefault();
    await load();
    const q = new URL(a.getAttribute('href') || '', location.href).searchParams;
    const rows = filtered(q);
    const blob = new Blob(['﻿' + HEADER + '\n' + rows.map(r => r._line).join('\n') + '\n'], { type: 'text/csv;charset=utf-8' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob); link.download = 'stokpintar_filtered_dataset.csv';
    document.body.appendChild(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 5000);
  });
  load();
})();
