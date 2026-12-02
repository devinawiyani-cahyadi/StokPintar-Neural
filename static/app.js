/* StokPintar Neural — tampilan (UI). Data & perhitungan ada di web/engine.js (window.SP). */
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const fmt = (v, d=0) => Number(v ?? 0).toLocaleString('id-ID', {maximumFractionDigits:d, minimumFractionDigits:d});
const pct = (v, d=2) => `${fmt(v, d)}%`;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let toastTimer;
const REDUCED = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const HARI = ['Senin','Selasa','Rabu','Kamis','Jumat','Sabtu','Minggu'];

function countUp(el, value, decimals=0, suffix='', duration=900) {
  if (!el) return;
  const target = Number(value);
  if (!Number.isFinite(target) || REDUCED) { el.textContent = Number.isFinite(target) ? fmt(target, decimals) + suffix : '—'; el.dataset.v = target; return; }
  const from = Number(el.dataset.v || 0), t0 = performance.now();
  el.dataset.v = target;
  const step = (now) => {
    const k = Math.min(1, (now - t0) / duration), e = 1 - Math.pow(1 - k, 3);
    el.textContent = fmt(from + (target - from) * e, decimals) + suffix;
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
function pop(el) { if (!el || REDUCED) return; el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop'); }
function showToast(message, undo) {
  const el = $('#toast');
  el.innerHTML = `<span>${esc(message)}</span>${undo ? '<button type="button" class="toast-undo">Urungkan</button>' : ''}`;
  el.classList.add('show'); el.classList.toggle('interactive', !!undo);
  if (undo) el.querySelector('.toast-undo').onclick = () => { undo(); el.classList.remove('show'); };
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), undo ? 6000 : 2800);
}
function setBusy(button, busy) {
  if (!button) return;
  if (busy) { button.dataset.original = button.innerHTML; button.disabled = true; button.innerHTML = `<span class="spinner"></span> Memproses…`; }
  else { button.disabled = false; button.innerHTML = button.dataset.original || button.innerHTML; }
}
function optionsFor(el, values, firstLabel=null, labelFn=v=>v) {
  if (!el) return;
  const current = el.value;
  el.innerHTML = (firstLabel ? `<option value="all">${firstLabel}</option>` : '') + values.map(v => `<option value="${esc(v)}">${esc(labelFn(v))}</option>`).join('');
  if ([...el.options].some(o => o.value === current)) el.value = current;
}
function download(name, text, type='text/csv;charset=utf-8') {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], {type})); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
const productLabel = id => { const p = SP.productInfo(id); return p.name && p.name !== id ? `${id} · ${p.name}` : id; };
const LEVEL = { kritis: ['crit', 'KRITIS'], menipis: ['low', 'MENIPIS'], aman: ['ok', 'AMAN'] };
const TYPE = { in: ['in', 'MASUK'], out: ['out', 'KELUAR'], sale: ['sale', 'PENJUALAN'], adjust: ['adj', 'PENYESUAIAN'] };
const SRC = { dataset: ['src-ds', 'DATASET'], manual: ['src-man', 'MANUAL'], csv: ['src-csv', 'CSV'] };

function drawLineChart(el, labels, series, height=235) {
  if (!el || !labels || !labels.length) { if(el) el.innerHTML='<div class="empty-state">Belum ada data</div>'; return; }
  const W=900,H=height, L=48,R=18,T=15,B=35, plotW=W-L-R,plotH=H-T-B;
  const vals=series.flatMap(s=>s.values.filter(v=>v!==null && v!==undefined && Number.isFinite(Number(v))).map(Number));
  let min=Math.min(...vals),max=Math.max(...vals); if(min===max){min-=1;max+=1;} const pad=(max-min)*.12; min-=pad;max+=pad;
  const x=i=>L+(labels.length<2?0:i/(labels.length-1))*plotW;
  const y=v=>T+(max-v)/(max-min)*plotH;
  let grid='';
  for(let i=0;i<5;i++){const yy=T+i*plotH/4;const value=max-i*(max-min)/4;grid+=`<line x1="${L}" y1="${yy}" x2="${W-R}" y2="${yy}" stroke="rgba(151,175,205,.13)" stroke-dasharray="3 5"/><text x="${L-9}" y="${yy+3}" fill="#71849b" font-size="10" text-anchor="end">${Math.round(value)}</text>`;}
  const tickIdx=[0,Math.floor((labels.length-1)/3),Math.floor(2*(labels.length-1)/3),labels.length-1].filter((v,i,a)=>a.indexOf(v)===i);
  let ticks=tickIdx.map(i=>`<text x="${x(i)}" y="${H-9}" fill="#70839a" font-size="9" text-anchor="middle">${String(labels[i]).slice(5)}</text>`).join('');
  let paths='';
  series.forEach(s=>{
    let d='',started=false;
    s.values.forEach((v,i)=>{if(v===null||v===undefined||!Number.isFinite(Number(v))){started=false;return;}d+=`${started?'L':'M'} ${x(i).toFixed(1)} ${y(Number(v)).toFixed(1)} `;started=true;});
    paths+=`<path d="${d}" fill="none" stroke="${s.color}" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" ${s.dash?'stroke-dasharray="7 6" class="fade-line"':'pathLength="1" class="draw-line"'}/>`;
  });
  el.innerHTML=`<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Data chart">${grid}${ticks}${paths}`+
    `<line class="hover-guide" x1="0" x2="0" y1="${T}" y2="${T+plotH}"/>`+
    series.map((s,i)=>`<circle class="hover-dot" data-s="${i}" r="5" fill="${s.color}"/>`).join('')+
    `<rect class="hover-capture" x="${L}" y="0" width="${plotW}" height="${H}"/></svg><div class="chart-tip" role="status" aria-live="polite"></div>`;
  attachChartHover(el,labels,series,{W,L,plotW,x,y});
}
// Tooltip grafik: arahkan kursor / sentuh grafik untuk melihat tanggal & nilai tiap garis
function attachChartHover(el,labels,series,g){
  const svg=el.querySelector('svg'),guide=svg.querySelector('.hover-guide'),tip=el.querySelector('.chart-tip');
  const dots=[...svg.querySelectorAll('.hover-dot')],cap=svg.querySelector('.hover-capture');
  const n=labels.length;
  const fmtV=v=>fmt(v,Number.isInteger(Number(v))?0:1);
  function show(clientX){
    const r=svg.getBoundingClientRect(); if(!r.width) return;
    const vx=(clientX-r.left)/r.width*g.W;
    const i=Math.max(0,Math.min(n-1,Math.round((vx-g.L)/g.plotW*(n-1))));
    const rows=[]; let topY=Infinity;
    series.forEach((s,k)=>{
      const v=s.values[i], ok=v!==null&&v!==undefined&&Number.isFinite(Number(v));
      dots[k].style.display=ok?'block':'none';
      if(ok){const yy=g.y(Number(v));dots[k].setAttribute('cx',g.x(i));dots[k].setAttribute('cy',yy);topY=Math.min(topY,yy);
        rows.push(`<div class="tip-row"><i style="background:${s.color}"></i><span>${s.name}</span><b>${fmtV(v)}</b></div>`);}
    });
    if(!rows.length){hide();return;}
    guide.setAttribute('x1',g.x(i));guide.setAttribute('x2',g.x(i));guide.style.display='block';
    tip.innerHTML=`<div class="tip-date">${labels[i]}</div>${rows.join('')}`;
    const scale=r.width/g.W, px=g.x(i)*scale, er=el.getBoundingClientRect(), off=r.left-er.left;
    tip.classList.add('show');
    const tw=tip.offsetWidth, flip=px+tw+18>r.width;
    const left=off+(flip?px-tw-12:px+12);
    tip.style.left=`${Math.max(4,Math.min(left,el.clientWidth-tw-4))}px`;
    tip.style.top=`${Math.max(4,(r.top-er.top)+topY*scale-tip.offsetHeight/2)}px`;
  }
  function hide(){tip.classList.remove('show');guide.style.display='none';dots.forEach(d=>d.style.display='none');}
  cap.addEventListener('pointermove',e=>show(e.clientX));
  cap.addEventListener('pointerdown',e=>show(e.clientX));
  // mouse: sembunyikan saat kursor keluar; layar sentuh: tetap tampil sampai mengetuk di luar grafik
  cap.addEventListener('pointerleave',e=>{if(e.pointerType==='mouse')hide();});
  document.addEventListener('pointerdown',e=>{if(!el.contains(e.target))hide();});
  hide();
}
function drawBars(el, items, color='linear-gradient(90deg,#5ce1db,#b9f16e)') {
  if(!el) return;
  if(!items?.length){el.innerHTML='<div class="empty-state">Belum ada data</div>';return;}
  const max=Math.max(...items.map(x=>x.value),1);
  el.innerHTML=items.map((x,i)=>`<div class="bar-item" style="--i:${i}" title="${x.name}: ${fmt(x.value)} unit (${(x.value/max*100).toFixed(1)}% dari produk teratas)"><div class="bar-item-top"><span>${x.name}</span><span>${fmt(x.value)}</span></div><div class="bar-track"><div class="bar-fill" style="width:${Math.max(2,x.value/max*100)}%"></div></div></div>`).join('');
}
function drawStoreBars(items) {
  const el=$('#store-bars'); if(!el)return; const max=Math.max(...items.map(x=>x.value),1);
  el.innerHTML=items.map((x,i)=>`<div class="store-bar" style="--i:${i}" data-tip="${x.name} · ${fmt(x.value)} unit" tabindex="0"><b>${(x.value/max*100).toFixed(0)}%</b><i style="height:${Math.max(8,x.value/max*92)}%"></i><span>${x.name}</span></div>`).join('');
}

// =========================================================== navigasi
const TITLES = { dashboard: 'Dashboard', data: 'Data & Produk', stok: 'Manajemen Stok', prediksi: 'Prediksi & Restock', tren: 'Riwayat & Tren' };
let CURRENT = 'dashboard';
function go(page, opts = {}) {
  if (!TITLES[page]) page = 'dashboard';
  CURRENT = page;
  $$('.page').forEach(p => p.classList.toggle('active', p.id === `page-${page}`));
  $$('.nav-link').forEach(b => { const on = b.dataset.page === page; b.classList.toggle('active', on); if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
  $('#page-title').textContent = TITLES[page];
  document.title = `${TITLES[page]} · StokPintar Neural`;
  if (location.hash.slice(1) !== page) history.replaceState(null, '', `#${page}`);
  RENDER[page](opts);
  if (!opts.keepScroll) window.scrollTo({ top: 0, behavior: REDUCED ? 'auto' : 'smooth' });
}
function refreshShared() {
  const stores = SP.stores(), prods = SP.products();
  $$('.sel-store').forEach(el => optionsFor(el, stores));
  $$('.sel-product').forEach(el => optionsFor(el, prods, null, productLabel));
  for (const id of ['#dash-store', '#t-store']) optionsFor($(id), stores, id === '#t-store' ? 'SEMUA TOKO' : null);
  for (const id of ['#dash-product', '#t-product']) optionsFor($(id), prods, id === '#t-product' ? 'SEMUA PRODUK' : null, productLabel);
  optionsFor($('#data-store'), stores, 'SEMUA'); optionsFor($('#data-product'), prods, 'SEMUA', productLabel);
  optionsFor($('#stock-store'), stores, 'SEMUA TOKO');
  const u = SP.user, nUser = u.sales.length + u.movements.length;
  $('#sys-rows').textContent = `${fmt(SP.merged().length)} baris`;
  $('#sys-user').textContent = nUser ? `${fmt(u.sales.length)} jual · ${fmt(u.movements.length)} stok` : 'belum ada';
  $('#source-label').textContent = u.sales.length ? 'DATASET + INPUT KAMU' : 'DATASET TERHUBUNG';
  const crit = SP.allStock('all').filter(s => s.level === 'kritis').length, badge = $('#nav-critical');
  badge.hidden = !crit; badge.textContent = crit;
}

// =========================================================== 01 DASHBOARD
function renderDashboard() {
  const store = $('#dash-store').value || 'S001', product = $('#dash-product').value || 'P0009', days = +$('#dash-days').value;
  const all = SP.merged(), last = SP.lastDate(), lastD = SP.toDay(last);
  const cat = SP.catalog(), stock = SP.allStock('all');
  countUp($('#k-products'), cat.length);
  $('#k-products-sub').textContent = `${cat.filter(p => p.custom).length} produk baru · ${SP.stores().length} toko`;
  countUp($('#k-stock'), SP.sum(stock.map(s => s.actual)), 0, '', 1100);
  const crit = stock.filter(s => s.level === 'kritis'), low = stock.filter(s => s.level === 'menipis');
  countUp($('#k-critical'), crit.length);
  $('#k-critical-sub').textContent = `kritis · ${low.length} menipis dari ${stock.length} stok`;
  const sold30 = all.filter(r => SP.toDay(r.date) > lastD - 30), prev30 = all.filter(r => { const d = SP.toDay(r.date); return d <= lastD - 30 && d > lastD - 60; });
  const s30 = SP.sum(sold30.map(r => r.sold)), p30 = SP.sum(prev30.map(r => r.sold));
  countUp($('#k-sold'), s30, 0, '', 1100);
  $('#k-sold-sub').textContent = p30 ? `${s30 >= p30 ? '▲' : '▼'} ${fmt(Math.abs((s30 - p30) / p30 * 100), 1)}% vs 30 hari sebelumnya` : 's/d ' + last;
  $('#date-stamp').textContent = `DATA TERAKHIR · ${last}`;

  const s = SP.series(store, product).slice(-days);
  const st = SP.stockOf(store, product);
  drawLineChart($('#dash-chart'), s.map(r => r.date), [
    { name: 'Terjual', color: '#5ce1db', values: s.map(r => r.sold) },
    { name: 'Stok', color: '#75a8ff', values: s.map((r, i) => i === s.length - 1 && st.custom ? st.actual : r.inv) },
  ]);
  $('#dash-period').textContent = s.length ? `${store} / ${productLabel(product)} · ${s[0].date} → ${s[s.length - 1].date}` : 'Belum ada data penjualan untuk produk ini';

  const alerts = [...crit, ...low].sort((a, b) => (a.cover ?? 0) - (b.cover ?? 0)).slice(0, 6);
  $('#dash-alerts').innerHTML = alerts.length ? alerts.map((a, i) => `<button class="alert-row ${LEVEL[a.level][0]}" style="--i:${i}" data-restock="${a.store}|${a.product}">
      <span class="lvl">${LEVEL[a.level][1]}</span><span class="who"><b>${esc(productLabel(a.product))}</b><small>${a.store} · stok ${fmt(a.actual)} / min ${fmt(a.min)}</small></span>
      <span class="cover">${a.cover !== null ? fmt(a.cover, 1) + ' hari' : '—'}</span><span class="go">Restock →</span></button>`).join('')
    : '<div class="empty-state small"><span>✓</span><strong>Semua stok aman</strong><small>Tidak ada stok di bawah minimum.</small></div>';
  $$('#dash-alerts [data-restock]').forEach(b => b.onclick = () => { const [s2, p2] = b.dataset.restock.split('|'); openRestock(s2, p2); });

  const tot = new Map(), byStore = new Map();
  for (const r of all) { tot.set(r.product, (tot.get(r.product) || 0) + r.sold); byStore.set(r.store, (byStore.get(r.store) || 0) + r.sold); }
  drawBars($('#dash-top'), [...tot.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([name, value]) => ({ name: productLabel(name), value })));
  drawStoreBars([...byStore.entries()].sort((a, b) => b[1] - a[1]).map(([name, value]) => ({ name, value })));
  renderActivity($('#dash-activity'), 6);
}
function renderActivity(el, n) {
  const mv = SP.user.movements.slice(-n).reverse();
  el.innerHTML = mv.length ? mv.map((m, i) => `<div class="activity-row" style="--i:${i}"><span class="tag ${TYPE[m.type][0]}">${TYPE[m.type][1]}</span>
      <span class="who"><b>${esc(productLabel(m.product))}</b><small>${m.store} · ${esc(m.time)}</small></span><span class="qty ${m.qty >= 0 ? 'plus' : 'minus'}">${m.qty >= 0 ? '+' : ''}${fmt(m.qty)}</span></div>`).join('')
    : '<div class="empty-state small"><span>◌</span><strong>Belum ada aktivitas</strong><small>Catat penjualan atau barang masuk di menu Data &amp; Produk / Manajemen Stok.</small></div>';
}
function openRestock(store, product) {
  go('prediksi');
  $('#p-store').value = store; $('#p-product').value = product; fillPlannerStock();
  runPredict();
}

// =========================================================== 02 DATA & PRODUK
let DATA_PAGE = 1;
function renderData() {
  const f = $('#f-sale');
  if (!f.date.value) f.date.value = SP.toStr(SP.toDay(SP.lastDate()) + 1);
  renderImports(); renderProducts(); renderTable();
}
function renderImports() {
  const imps = SP.user.imports.slice().reverse();
  $('#import-list').innerHTML = imps.map(im => `<div class="import-row"><div><b>📄 ${esc(im.file)}</b><small>${esc(im.time)} · ${fmt(im.ok)} baris masuk${im.bad ? ` · <span class="bad">${fmt(im.bad)} dilewati (baris ${im.badLines.join(', ')}${im.bad > 5 ? ', …' : ''})</span>` : ''}${im.from ? ` · ${im.from} s/d ${im.to}` : ''}</small></div>
    <div class="row-actions"><button class="text-link" data-showimp="${im.id}">Lihat</button><button class="text-link danger" data-undoimp="${im.id}">Batalkan</button></div></div>`).join('');
  $$('[data-showimp]').forEach(b => b.onclick = () => { $('#data-src').value = 'csv'; DATA_PAGE = 1; renderTable(); $('#data-body').scrollIntoView({ behavior: 'smooth', block: 'center' }); });
  $$('[data-undoimp]').forEach(b => b.onclick = () => {
    const im = SP.user.imports.find(x => x.id === +b.dataset.undoimp);
    if (!confirm(`Hapus semua data dari "${im.file}" (${im.ok} baris)?`)) return;
    const n = SP.undoImport(im.id); refreshShared(); renderData(); showToast(`${fmt(n)} baris dari ${im.file} dihapus.`);
  });
}
function renderProducts() {
  const cat = SP.catalog(), stock = SP.allStock('all');
  $('#product-count').textContent = `${cat.length} PRODUK`;
  $('#product-body').innerHTML = cat.map((p, i) => {
    const ss = stock.filter(s => s.product === p.id), tot = SP.sum(ss.map(s => s.actual));
    const lvl = ss.some(s => s.level === 'kritis') ? 'kritis' : ss.some(s => s.level === 'menipis') ? 'menipis' : 'aman';
    return `<tr style="--i:${Math.min(i, 20)}"><td>${p.id}${p.custom ? ' <span class="best-tag">BARU</span>' : ''}</td><td>${esc(p.name)}</td><td>${esc(p.category)}</td><td>${p.price ? fmt(p.price, 2) : '—'}</td><td>${fmt(p.sold)}</td><td>${fmt(tot)}</td><td><span class="lvl-pill ${LEVEL[lvl][0]}">${LEVEL[lvl][1]}</span></td></tr>`;
  }).join('');
}
function filteredRows() {
  const st = $('#data-store').value || 'all', pr = $('#data-product').value || 'all', src = $('#data-src').value, q = $('#data-search').value.trim().toLowerCase();
  return SP.merged().filter(r => (st === 'all' || r.store === st) && (pr === 'all' || r.product === pr) && (src === 'all' || r.src === src) &&
    (!q || `${r.date} ${r.store} ${r.product} ${r.category} ${SP.productInfo(r.product).name}`.toLowerCase().includes(q)));
}
function renderTable() {
  const rows = filteredRows().reverse(), size = 15, pages = Math.max(1, Math.ceil(rows.length / size));
  DATA_PAGE = Math.min(Math.max(1, DATA_PAGE), pages);
  const chunk = rows.slice((DATA_PAGE - 1) * size, DATA_PAGE * size);
  $('#data-count').textContent = `${fmt(rows.length)} baris`;
  $('#page-indicator').textContent = `Halaman ${fmt(DATA_PAGE)} / ${fmt(pages)}`;
  $('#prev-page').disabled = DATA_PAGE <= 1; $('#next-page').disabled = DATA_PAGE >= pages;
  $('#data-body').innerHTML = chunk.length ? chunk.map(r => `<tr><td>${r.date}</td><td>${r.store}</td><td>${esc(productLabel(r.product))}</td><td>${esc(r.category || '—')}</td><td>${r.inv ?? '—'}</td><td><b>${fmt(r.sold)}</b></td><td>${r.price ? fmt(r.price, 2) : '—'}</td><td>${r.promo === null || r.promo === undefined ? '—' : r.promo ? 'YA' : 'TIDAK'}</td><td>${esc(r.season)}</td>
      <td><span class="src-pill ${SRC[r.src][0]}">${SRC[r.src][1]}</span></td><td>${r.id ? `<button class="icon-mini" data-delsale="${r.id}" title="Hapus input ini" aria-label="Hapus penjualan ${r.product} ${r.date}">✕</button>` : ''}</td></tr>`).join('')
    : '<tr><td colspan="11" class="table-loading">Tidak ada data untuk filter ini.</td></tr>';
  $$('[data-delsale]').forEach(b => b.onclick = () => {
    const id = +b.dataset.delsale, hadMove = SP.user.movements.some(m => m.saleId === id);
    const s = SP.deleteSale(id); refreshShared(); renderData();
    showToast(`Penjualan ${s.product} ${s.date} dihapus.`, () => { SP.addSale({ ...s, reduce: hadMove }, s.src, s.imp); refreshShared(); renderData(); });
  });
}
function bindData() {
  $('#f-sale').addEventListener('submit', e => {
    e.preventDefault();
    const f = e.target, sold = Number(f.sold.value);
    if (!f.date.value || !(sold >= 0) || f.sold.value === '') { f.sold.focus(); showToast('Isi tanggal dan jumlah terjual dengan benar.'); return; }
    const s = SP.addSale({ date: f.date.value, store: f.store.value, product: f.product.value, sold, price: f.price.value, reduce: f.reduce.checked });
    refreshShared(); renderData();
    showToast(`Tersimpan: ${s.product} di ${s.store}, ${fmt(sold)} unit (${s.date}).`, () => { SP.deleteSale(s.id); refreshShared(); renderData(); });
    f.sold.value = ''; f.price.value = ''; f.date.value = SP.toStr(SP.toDay(f.date.value) + 1);
  });
  const handleFile = file => {
    if (!file) return;
    const rd = new FileReader();
    rd.onload = () => {
      const r = SP.parseCsv(String(rd.result), file.name);
      if (r.error) { showToast(r.error); return; }
      refreshShared(); renderData();
      showToast(`${file.name}: ${fmt(r.ok)} baris masuk${r.bad ? `, ${fmt(r.bad)} dilewati` : ''}.`);
    };
    rd.readAsText(file);
  };
  $('#csv-file').addEventListener('change', e => { handleFile(e.target.files[0]); e.target.value = ''; });
  const dz = $('#drop-zone');
  ['dragenter', 'dragover'].forEach(t => dz.addEventListener(t, e => { e.preventDefault(); dz.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(t => dz.addEventListener(t, e => { e.preventDefault(); dz.classList.remove('over'); }));
  dz.addEventListener('drop', e => handleFile(e.dataTransfer.files[0]));
  $('#dl-template').onclick = () => download('contoh_penjualan.csv', '﻿tanggal,toko,produk,jumlah,harga\n2024-01-02,S001,P0009,128,55.4\n2024-01-02,S002,P0003,96,41.0\n');
  $('#f-product').addEventListener('submit', e => {
    e.preventDefault();
    const f = e.target;
    if (!f.name.value.trim()) { f.name.focus(); showToast('Isi nama produk.'); return; }
    const id = SP.addProduct({ name: f.name.value, category: f.category.value, price: f.price.value });
    f.reset(); refreshShared(); renderData(); showToast(`Produk ${id} ditambahkan. Catat penjualannya agar bisa diprediksi.`);
  });
  ['#data-store', '#data-product', '#data-src'].forEach(id => $(id).addEventListener('change', () => { DATA_PAGE = 1; renderTable(); }));
  let t; $('#data-search').addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { DATA_PAGE = 1; renderTable(); }, 220); });
  $('#prev-page').onclick = () => { DATA_PAGE--; renderTable(); };
  $('#next-page').onclick = () => { DATA_PAGE++; renderTable(); };
  $('#export-btn').onclick = () => { const rows = filteredRows(); download('stokpintar_penjualan.csv', SP.exportCsv(rows)); showToast(`${fmt(rows.length)} baris diekspor.`); };
  $('#reset-all').onclick = () => {
    if (!confirm('Hapus SEMUA data yang kamu input (penjualan, produk baru, pengaturan stok, barang masuk/keluar)? Dataset asli tetap ada.')) return;
    SP.resetAll(); refreshShared(); renderData(); showToast('Semua data input dihapus.');
  };
}

// =========================================================== 03 MANAJEMEN STOK
function renderStock() {
  const fs = $('#f-stock'), fm = $('#f-move');
  if (!fm.date.value) fm.date.value = SP.toStr(SP.toDay(SP.lastDate()) + 1);
  fillStockForm(); updateMovePreview();
  const all = SP.allStock('all');
  const c = { kritis: 0, menipis: 0, aman: 0 }; all.forEach(s => c[s.level]++);
  $('#stock-summary').innerHTML = Object.entries(c).map(([k, v]) => `<button class="sum-chip ${LEVEL[k][0]}" data-level="${k}"><b>${v}</b><span>${LEVEL[k][1]}</span></button>`).join('');
  $$('#stock-summary [data-level]').forEach(b => b.onclick = () => { $('#stock-level').value = b.dataset.level; renderStockTable(); $('#stock-body').scrollIntoView({ behavior: 'smooth', block: 'center' }); });
  renderStockTable(); renderMoves();
}
function renderStockTable() {
  const lvl = $('#stock-level').value, rows = SP.allStock($('#stock-store').value || 'all').filter(s => lvl === 'all' || s.level === lvl)
    .sort((a, b) => ({ kritis: 0, menipis: 1, aman: 2 }[a.level] - { kritis: 0, menipis: 1, aman: 2 }[b.level]) || (a.cover ?? 0) - (b.cover ?? 0));
  $('#stock-body').innerHTML = rows.length ? rows.map((s, i) => `<tr style="--i:${Math.min(i, 20)}"><td>${s.store}</td><td>${esc(productLabel(s.product))}</td><td><b>${fmt(s.actual)}</b></td><td>${fmt(s.min)}</td><td>${fmt(s.avg, 1)}</td>
      <td>${s.cover !== null ? fmt(s.cover, 1) + ' hari' : '—'}</td><td><span class="lvl-pill ${LEVEL[s.level][0]}">${LEVEL[s.level][1]}</span></td><td class="muted-cell">${esc(s.updated)}</td>
      <td class="row-actions"><button class="text-link" data-edit="${s.store}|${s.product}">Atur</button><button class="text-link" data-plan="${s.store}|${s.product}">Restock</button></td></tr>`).join('')
    : '<tr><td colspan="9" class="table-loading">Tidak ada stok dengan status ini.</td></tr>';
  $$('[data-edit]').forEach(b => b.onclick = () => { const [st, pr] = b.dataset.edit.split('|'); const f = $('#f-stock'); f.store.value = st; f.product.value = pr; fillStockForm(); f.scrollIntoView({ behavior: 'smooth', block: 'center' }); f.actual.focus({ preventScroll: true }); });
  $$('[data-plan]').forEach(b => b.onclick = () => { const [st, pr] = b.dataset.plan.split('|'); openRestock(st, pr); });
}
function renderMoves() {
  const mv = SP.user.movements.slice().reverse();
  $('#move-body').innerHTML = mv.length ? mv.slice(0, 60).map(m => `<tr><td class="muted-cell">${esc(m.time)}</td><td>${m.date}</td><td>${m.store}</td><td>${esc(productLabel(m.product))}</td><td><span class="tag ${TYPE[m.type][0]}">${TYPE[m.type][1]}</span></td>
      <td class="${m.qty >= 0 ? 'plus' : 'minus'}"><b>${m.qty >= 0 ? '+' : ''}${fmt(m.qty)}</b></td><td>${fmt(m.before)} → <b>${fmt(m.after)}</b></td><td>${esc(m.note || '—')}</td>
      <td><button class="icon-mini" data-undomove="${m.id}" title="Batalkan" aria-label="Batalkan pergerakan ini">↺</button></td></tr>`).join('')
    : '<tr><td colspan="9" class="table-loading">Belum ada barang masuk / keluar.</td></tr>';
  $$('[data-undomove]').forEach(b => b.onclick = () => { SP.undoMove(+b.dataset.undomove); refreshShared(); renderStock(); showToast('Pergerakan stok dibatalkan.'); });
}
function fillStockForm() {
  const f = $('#f-stock'), s = SP.stockOf(f.store.value, f.product.value);
  f.actual.value = s.actual; f.min.value = s.min; f.lead.value = s.lead;
  $('#ai-note').hidden = true;
  $('#ai-estimate').disabled = SP.series(f.store.value, f.product.value).filter(r => r.inv !== null && r.inv !== undefined).length < 30;
}
function aiEstimate() {
  const f = $('#f-stock'), s = SP.series(f.store.value, f.product.value), last = s[s.length - 1];
  const est = last ? SP.estimateStock(f.store.value, f.product.value, last.sold) : null;
  if (!est) { showToast('Estimasi AI butuh minimal 30 hari riwayat stok untuk produk ini.'); return; }
  const v = Math.round(est.value);
  f.actual.value = v; pop(f.actual);
  const note = $('#ai-note');
  note.innerHTML = `✦ Perkiraan AI: <b>${fmt(v)} unit</b> — dari penjualan terakhir ${fmt(last.sold)} unit (${last.date}). Stok tidak mungkin kurang dari unit yang terjual. Klik <b>Simpan</b> untuk memakai angka ini, atau ganti dengan hasil hitung fisik.`;
  note.hidden = false;
}
function updateMovePreview() {
  const f = $('#f-move'), s = SP.stockOf(f.store.value, f.product.value), q = Math.abs(+f.qty.value || 0), type = f.type.value;
  const after = type === 'in' ? s.actual + q : Math.max(0, s.actual - q);
  const st = SP.stockStatus({ ...s, actual: after });
  $('#move-preview').innerHTML = `Stok ${f.store.value} / ${esc(productLabel(f.product.value))}: <b>${fmt(s.actual)}</b> → <b class="${type === 'in' ? 'plus' : 'minus'}">${fmt(after)}</b> unit <span class="lvl-pill ${LEVEL[st.level][0]}">${LEVEL[st.level][1]}</span>${type === 'out' && q > s.actual ? ' <span class="bad">· melebihi stok, akan jadi 0</span>' : ''}`;
}
function bindStock() {
  const fs = $('#f-stock'), fm = $('#f-move');
  [fs.store, fs.product].forEach(el => el.addEventListener('change', fillStockForm));
  $('#ai-estimate').onclick = aiEstimate;
  fs.addEventListener('submit', e => {
    e.preventDefault();
    const a = +fs.actual.value, m = +fs.min.value, l = +fs.lead.value;
    if (fs.actual.value === '' || a < 0 || m < 0 || l < 0) { showToast('Isi stok aktual, minimum, dan lead time dengan angka ≥ 0.'); return; }
    SP.setStock(fs.store.value, fs.product.value, { actual: a, min: m, lead: l });
    refreshShared(); renderStock(); showToast(`Stok ${fs.store.value} / ${fs.product.value} disimpan: ${fmt(a)} unit (min ${fmt(m)}).`);
  });
  [fm.store, fm.product, fm.qty].forEach(el => el.addEventListener('input', updateMovePreview));
  $$('#f-move [name=type]').forEach(el => el.addEventListener('change', updateMovePreview));
  fm.addEventListener('submit', e => {
    e.preventDefault();
    const q = +fm.qty.value;
    if (!(q > 0) || !fm.date.value) { fm.qty.focus(); showToast('Isi tanggal dan jumlah (lebih dari 0).'); return; }
    const m = SP.move(fm.store.value, fm.product.value, fm.type.value, q, fm.date.value, fm.note.value);
    fm.qty.value = ''; fm.note.value = '';
    refreshShared(); renderStock();
    showToast(`${m.type === 'in' ? 'Barang masuk' : 'Barang keluar'} dicatat: stok ${fmt(m.before)} → ${fmt(m.after)}.`, () => { SP.undoMove(m.id); refreshShared(); renderStock(); });
  });
  ['#stock-store', '#stock-level'].forEach(id => $(id).addEventListener('change', renderStockTable));
}

// =========================================================== 04 PREDIKSI & RESTOCK
let LAST_PLAN = null;
function fillPlannerStock() {
  const s = SP.stockOf($('#p-store').value, $('#p-product').value);
  $('#p-current').value = s.actual; $('#p-lead').value = Math.max(1, s.lead || 3);
}
function renderPredict() { if (!$('#p-current').value) fillPlannerStock(); }
async function runPredict() {
  const btn = $('#run-predict'); setBusy(btn, true);
  await new Promise(r => setTimeout(r, 30));
  try {
    const store = $('#p-store').value, product = $('#p-product').value, horizon = +$('#p-horizon').value;
    const lead = Math.min(60, Math.max(1, parseInt($('#p-lead').value, 10) || 3)), review = Math.min(60, Math.max(1, parseInt($('#p-review').value, 10) || 7));
    const current = Math.max(0, +$('#p-current').value || 0), inbound = Math.max(0, +$('#p-inbound').value || 0);
    const p = SP.plan({ store, product, lead, review, service: $('#p-service').value, current, inbound });
    const f = SP.forecast(store, product, horizon);
    LAST_PLAN = { ...p, store, product };
    drawLineChart($('#fc-chart'), [...f.history.map(x => x.date), ...f.predictions.map(x => x.date)], [
      { name: 'Aktual', values: [...f.history.map(x => x.demand), ...f.predictions.map(() => null)], color: '#5ce1db' },
      { name: 'Prediksi', values: [...f.history.map(() => null), ...f.predictions.map(x => x.demand)], color: '#c4f36b', dash: true }], 300);
    $('#fc-sub').textContent = `${store} / ${productLabel(product)} · data s/d ${f.asOf} · prediksi ${horizon} hari · metode: ${f.method}`;
    countUp($('#fc-total'), f.total, 1); countUp($('#fc-avg'), f.avg, 1); countUp($('#fc-rmse'), f.rmse, 1);
    $('#plan-title').textContent = `${store} / ${productLabel(product)}`;
    const label = { REORDER: 'PESAN SEKARANG', WATCH: 'PANTAU', HEALTHY: 'AMAN' }[p.status];
    const chip = $('#plan-status'); chip.textContent = label; chip.className = `status-chip ${p.status.toLowerCase()}`;
    countUp($('#rec-order'), p.order); pop($('#rec-order'));
    $('#plan-summary').textContent = p.status === 'REORDER' ? `Stok tersedia (${fmt(p.avail)}) sudah di bawah titik pesan ulang. Pesan ${fmt(p.order)} unit sekarang agar cukup ${lead + review} hari.`
      : p.status === 'WATCH' ? `Stok masih di atas titik pesan ulang tapi di bawah target. Siapkan pembelian ${fmt(p.order)} unit.`
      : 'Stok tersedia sudah di atas target. Belum perlu membeli.';
    countUp($('#r-rop'), p.rop, 1); countUp($('#r-safety'), p.safety, 1); countUp($('#r-target'), p.target, 1);
    $('#coverage-fill').style.width = `${p.target > 0 ? Math.min(100, p.avail / p.target * 100) : 0}%`;
    $('#r-cover').textContent = `${fmt(p.avail)} / ${fmt(p.target, 0)} unit · cukup ±${p.md > 0 ? fmt(p.avail / p.md, 1) : '—'} hari`;
    $('#apply-restock').hidden = !(p.order > 0);
    showToast(`Prediksi selesai · rekomendasi beli ${fmt(p.order)} unit.`);
  } catch (e) { showToast(e.message); }
  finally { setBusy(btn, false); }
}
function bindPredict() {
  ['#p-store', '#p-product'].forEach(id => $(id).addEventListener('change', fillPlannerStock));
  $('#run-predict').onclick = runPredict;
  $('#apply-restock').onclick = () => {
    if (!LAST_PLAN || !(LAST_PLAN.order > 0)) return;
    const m = SP.move(LAST_PLAN.store, LAST_PLAN.product, 'in', LAST_PLAN.order, SP.toStr(SP.toDay(SP.lastDate()) + 1), 'Restock (rekomendasi AI)');
    refreshShared(); fillPlannerStock();
    showToast(`Barang masuk ${fmt(LAST_PLAN.order)} unit dicatat. Stok: ${fmt(m.before)} → ${fmt(m.after)}.`, () => { SP.undoMove(m.id); refreshShared(); fillPlannerStock(); });
    runPredict();
  };
}

// =========================================================== 05 RIWAYAT & TREN
function renderTrend() {
  const st = $('#t-store').value || 'all', pr = $('#t-product').value || 'all', agg = $('#t-agg').value, range = +$('#t-range').value;
  let rows = SP.merged().filter(r => (st === 'all' || r.store === st) && (pr === 'all' || r.product === pr));
  const lastD = SP.toDay(SP.lastDate());
  if (range) rows = rows.filter(r => SP.toDay(r.date) > lastD - range);
  const daily = new Map(); rows.forEach(r => daily.set(r.date, (daily.get(r.date) || 0) + r.sold));
  const days = [...daily.keys()].sort(), vals = days.map(d => daily.get(d));
  const total = SP.sum(vals);
  countUp($('#t-total'), total, 0, '', 1100); $('#t-total-sub').textContent = days.length ? `${days[0]} – ${days[days.length - 1]}` : '—';
  countUp($('#t-avg'), days.length ? total / days.length : 0, 1);
  const dowS = Array(7).fill(0), dowN = Array(7).fill(0);
  days.forEach((d, i) => { const w = (new Date(SP.toDay(d) * 86400000).getUTCDay() + 6) % 7; dowS[w] += vals[i]; dowN[w]++; });
  const dow = dowS.map((s, i) => dowN[i] ? s / dowN[i] : 0);
  $('#t-best').textContent = days.length ? HARI[dow.indexOf(Math.max(...dow))] : '—';
  const l30 = SP.sum(vals.slice(-30)), p30 = SP.sum(vals.slice(-60, -30));
  const g = vals.length >= 60 && p30 > 0 ? (l30 - p30) / p30 * 100 : null;
  const ge = $('#t-growth'); ge.textContent = g === null ? '—' : `${g >= 0 ? '+' : ''}${fmt(g, 1)}%`; ge.className = `kpi-value ${g === null ? '' : g >= 0 ? 'plus' : 'minus'}`;
  const pk = vals.length ? vals.indexOf(Math.max(...vals)) : -1;
  countUp($('#t-peak'), pk >= 0 ? vals[pk] : 0); $('#t-peak-sub').textContent = pk >= 0 ? days[pk] : '—';
  const groups = new Map();
  days.forEach((d, i) => {
    let k = d;
    if (agg === 'week') { const x = SP.toDay(d); k = SP.toStr(x - ((new Date(x * 86400000).getUTCDay() + 6) % 7)); }
    else if (agg === 'month') k = d.slice(0, 7);
    groups.set(k, (groups.get(k) || 0) + vals[i]);
  });
  const labels = [...groups.keys()], gv = [...groups.values()], win = { day: 7, week: 4, month: 3 }[agg];
  const ma = gv.map((_, i) => { const w = gv.slice(Math.max(0, i - win + 1), i + 1); return Math.round(SP.mean(w) * 10) / 10; });
  drawLineChart($('#t-chart'), labels, [{ name: 'Terjual', color: '#5ce1db', values: gv }, { name: `Rata-rata ${win} periode`, color: '#f5b85c', values: ma }], 260);
  $('#t-title').textContent = `Tren penjualan ${{ day: 'harian', week: 'mingguan', month: 'bulanan' }[agg]}`;
  $('#t-sub').textContent = `${st === 'all' ? 'Semua toko' : st} · ${pr === 'all' ? 'semua produk' : productLabel(pr)} · ${labels.length} periode`;
  drawBars($('#t-dow'), HARI.map((h, i) => ({ name: h, value: Math.round(dow[i] * 10) / 10 })));
  renderEvaluation(st, pr);
}
function renderEvaluation(st, pr) {
  const ev = SP.evaluation, all = ev.overall;
  $('#ev-cutoff').textContent = ev.cutoff;
  const s = st === 'all' ? 'S001' : st, p = pr === 'all' ? 'P0009' : pr, e = ev.per_sku[`${s}|${p}`];
  $('#ev-all').textContent = pct(all.model.wape); $('#ev-all-b').textContent = `baseline ${pct(all.baseline.wape)} · ${fmt(ev.test_rows)} baris uji`;
  if (!e) {
    ['#ev-mae', '#ev-wape', '#ev-r2'].forEach(id => $(id).textContent = '—'); ['#ev-mae-b', '#ev-wape-b', '#ev-r2-b'].forEach(id => $(id).textContent = 'produk baru: belum ada data uji');
    $('#ev-badge').textContent = `${s} / ${p}`; $('#ev-chart').innerHTML = '<div class="empty-state"><span>◌</span><strong>Belum ada evaluasi</strong><small>Evaluasi tersedia untuk produk dari dataset.</small></div>';
    $('#ev-range').textContent = '—'; $('#ev-note').textContent = '—'; return;
  }
  $('#ev-badge').textContent = `${s} / ${p}${st === 'all' || pr === 'all' ? ' (contoh)' : ''}`;
  const cmp = (id, m, b, d, lowBetter = true) => {
    $(id).textContent = m === null ? '—' : fmt(m, d) + (id === '#ev-wape' ? '%' : '');
    const better = m !== null && b !== null && (lowBetter ? m < b : m > b);
    $(id).className = better ? 'plus' : 'minus';
    $(id + '-b').textContent = `baseline ${b === null ? '—' : fmt(b, d) + (id === '#ev-wape' ? '%' : '')} · ${better ? 'lebih baik' : 'belum lebih baik'}`;
  };
  cmp('#ev-mae', e.model.mae, e.base_metrics.mae, 1); cmp('#ev-wape', e.model.wape, e.base_metrics.wape, 1); cmp('#ev-r2', e.model.r2, e.base_metrics.r2, 3, false);
  const start = SP.toDay(e.start), n = e.actual.length, labels = Array.from({ length: n }, (_, i) => SP.toStr(start + i));
  drawLineChart($('#ev-chart'), labels, [{ name: 'Aktual', color: '#5ce1db', values: e.actual }, { name: 'Prediksi XGBoost', color: '#c4f36b', values: e.pred },
    { name: 'Baseline rata-rata', color: '#7d8da3', values: Array(n).fill(e.baseline), dash: true }], 240);
  $('#ev-range').textContent = `${labels[0]} → ${labels[n - 1]} · ${n} hari uji`;
  $('#ev-note').textContent = `Garis hijau = prediksi XGBoost untuk tanggal yang tidak pernah dilihat model saat dilatih. Di dataset sintetis ini penjualan harian hampir acak, jadi XGBoost (WAPE ${pct(all.model.wape)}) setara dengan baseline rata-rata per SKU (${pct(all.baseline.wape)}). Artinya prediksi AI berguna sebagai perkiraan rata-rata permintaan untuk restock, bukan untuk menebak lonjakan harian. Dengan data penjualan nyata yang punya pola musiman, keunggulan model biasanya lebih terlihat.`;
}

// =========================================================== mulai
const RENDER = { dashboard: renderDashboard, data: renderData, stok: renderStock, prediksi: renderPredict, tren: renderTrend };
function setGreeting() {
  const h = new Date().getHours();
  $('#greeting').textContent = h < 11 ? 'Selamat pagi.' : h < 15 ? 'Selamat siang.' : h < 19 ? 'Selamat sore.' : 'Selamat malam.';
}
async function init() {
  setGreeting();
  try {
    await SP.load();
    refreshShared();
    $('#dash-store').value = 'S001'; $('#dash-product').value = 'P0009';
    $('#p-store').value = 'S001'; $('#p-product').value = 'P0009';
    $$('.nav-link').forEach(b => b.addEventListener('click', () => go(b.dataset.page)));
    document.addEventListener('click', e => { const g = e.target.closest('[data-goto]'); if (g) go(g.dataset.goto); });
    $('#dash-apply').onclick = renderDashboard;
    ['#dash-store', '#dash-product', '#dash-days'].forEach(id => $(id).addEventListener('change', renderDashboard));
    $('#t-apply').onclick = renderTrend;
    ['#t-store', '#t-product', '#t-agg', '#t-range'].forEach(id => $(id).addEventListener('change', renderTrend));
    $('#refresh-btn').onclick = () => { refreshShared(); RENDER[CURRENT]({}); showToast('Tampilan diperbarui.'); };
    $('#notice-dismiss').onclick = () => $('.data-notice').remove();
    bindData(); bindStock(); bindPredict();
    window.addEventListener('hashchange', () => { const p = location.hash.slice(1); if (p !== CURRENT && TITLES[p]) go(p); });
    go(TITLES[location.hash.slice(1)] ? location.hash.slice(1) : 'dashboard', { keepScroll: true });
    if (!SP.save()) showToast('Browser memblokir penyimpanan: data input tidak akan tersimpan setelah halaman ditutup.');
  } catch (e) { console.error(e); showToast(`Gagal memuat: ${e.message}`); }
}
document.addEventListener('DOMContentLoaded', init);
