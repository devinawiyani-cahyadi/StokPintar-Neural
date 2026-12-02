const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const fmt = (v, d=0) => Number(v ?? 0).toLocaleString('id-ID', {maximumFractionDigits:d, minimumFractionDigits:d});
const pct = (v) => `${Number(v).toFixed(2)}%`;
let META = null;
let DATA_PAGE = 1;
let DATA_PAGES = 1;
let lastForecast = null;
let toastTimer;

async function api(url) {
  const response = await fetch(url, {cache:'no-store'});
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
  return data;
}
function showToast(message) {
  const el = $('#toast'); el.textContent = message; el.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(()=>el.classList.remove('show'), 2600);
}
function setBusy(button, busy, label) {
  if (!button) return;
  if (busy) { button.dataset.original = button.innerHTML; button.disabled = true; button.innerHTML = `<span class="spinner"></span> Working...`; }
  else { button.disabled = false; button.innerHTML = button.dataset.original || label || button.innerHTML; }
}
function optionsFor(el, values, firstLabel=null) {
  if (!el) return;
  const current = el.value;
  el.innerHTML = '';
  if (firstLabel) { const opt=document.createElement('option'); opt.value='all'; opt.textContent=firstLabel; el.appendChild(opt); }
  values.forEach(v=>{ const opt=document.createElement('option'); opt.value=v; opt.textContent=v; el.appendChild(opt); });
  if ([...el.options].some(o=>o.value===current)) el.value=current;
}
function initNavigation() {
  function go(page) {
    $$('.page').forEach(p=>p.classList.toggle('active', p.id===`page-${page}`));
    $$('.nav-link').forEach(b=>b.classList.toggle('active', b.dataset.page===page));
    const title={dashboard:'Overview',forecast:'AI Forecast',planner:'Stock Planner',model:'Model Lab',data:'Data Explorer'}[page] || 'Overview';
    $('#page-title').textContent=title;
    if(page==='model') loadBenchmark();
    if(page==='data') loadData();
  }
  $$('.nav-link').forEach(b=>b.addEventListener('click',()=>go(b.dataset.page)));
  $$('[data-goto]').forEach(b=>b.addEventListener('click',()=>go(b.dataset.goto)));
}

function drawLineChart(el, labels, series, height=235) {
  if (!el || !labels || !labels.length) { if(el) el.innerHTML='<div class="empty-state">No data available</div>'; return; }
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
    paths+=`<path d="${d}" fill="none" stroke="${s.color}" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" ${s.dash?'stroke-dasharray="7 6"':''}/>`;
  });
  el.innerHTML=`<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Data chart">${grid}${ticks}${paths}</svg>`;
}
function drawBars(el, items, color='linear-gradient(90deg,#5ce1db,#b9f16e)') {
  if(!el) return;
  if(!items?.length){el.innerHTML='<div class="empty-state">No records</div>';return;}
  const max=Math.max(...items.map(x=>x.value),1);
  el.innerHTML=items.map((x,i)=>`<div class="bar-item"><div class="bar-item-top"><span>${x.name}</span><span>${fmt(x.value)}</span></div><div class="bar-track"><div class="bar-fill" style="width:${Math.max(2,x.value/max*100)}%"></div></div></div>`).join('');
}
function drawStoreBars(items) {
  const el=$('#store-bars'); if(!el)return; const max=Math.max(...items.map(x=>x.value),1);
  el.innerHTML=items.map(x=>`<div class="store-bar"><b>${(x.value/max*100).toFixed(0)}%</b><i style="height:${Math.max(8,x.value/max*92)}%"></i><span>${x.name}</span></div>`).join('');
}
async function loadOverview() {
  const store=$('#overview-store')?.value || 'S001';
  const product=$('#overview-product')?.value || 'P0009';
  const days=$('#overview-days')?.value || '90';
  const data=await api(`/api/overview?store=${encodeURIComponent(store)}&product=${encodeURIComponent(product)}&days=${days}`);
  $('#kpi-records').textContent=fmt(data.kpis.records);
  $('#kpi-sales').textContent=fmt(data.kpis.units_sold);
  $('#kpi-inventory').textContent=fmt(data.kpis.avg_inventory,1);
  $('#kpi-pairs').textContent=`${fmt(META.dataset.sku_store_pairs)} pairs`;
  const labels=data.chart.map(x=>x.date);
  drawLineChart($('#overview-chart'),labels,[
    {name:'Units sold',color:'#5ce1db',values:data.chart.map(x=>x.sales)},
    {name:'Inventory',color:'#75a8ff',values:data.chart.map(x=>x.inventory)}
  ]);
  $('#trend-period').textContent=`${labels[0] || '—'} → ${labels[labels.length-1] || '—'} · ${data.chart.length} records`;
  drawBars($('#top-products'),data.top_products);
  drawStoreBars(data.stores);
}
async function loadSnapshot() {
  const store=$('#planner-store').value, product=$('#planner-product').value;
  const snap=await api(`/api/snapshot?store=${store}&product=${product}`);
  $('#current-stock').value=snap.inventory;
  $('#incoming-stock').value=snap.units_ordered;
  $('#current-stock').dataset.asof=snap.date;
}
async function loadForecast() {
  const btn=$('#run-forecast');setBusy(btn,true);
  try{
    const store=$('#forecast-store').value,product=$('#forecast-product').value,horizon=$('#forecast-horizon').value;
    const d=await api(`/api/forecast?store=${store}&product=${product}&horizon=${horizon}`);lastForecast=d;
    const labels=[...d.history.map(x=>x.date),...d.predictions.map(x=>x.date)];
    const actual=[...d.history.map(x=>x.demand),...d.predictions.map(()=>null)];
    const pred=[...d.history.map(()=>null),...d.predictions.map(x=>x.demand)];
    drawLineChart($('#forecast-chart'),labels,[{name:'Actual',values:actual,color:'#5ce1db'},{name:'Forecast',values:pred,color:'#c4f36b',dash:true}],300);
    $('#forecast-chart-sub').textContent=`${store} / ${product} · as of ${d.as_of} · forecast ${horizon} days`;
    $('#forecast-total').textContent=fmt(d.total_demand,1);
    $('#forecast-average').textContent=fmt(d.average_daily_demand,1);
    $('#forecast-rmse').textContent=fmt(d.demand_rmse,1);
    showToast('Demand forecast generated from the trained model.');
  }catch(e){showToast(e.message);}finally{setBusy(btn,false);}
}
async function calculatePlanner() {
  const btn=$('#calculate-stock');setBusy(btn,true);
  try{
    const params=new URLSearchParams({
      store:$('#planner-store').value, product:$('#planner-product').value,
      horizon:$('#lead-time').value, lead_time:$('#lead-time').value,
      review_period:$('#review-period').value, service:$('#service-level').value,
      current_stock:$('#current-stock').value, inbound:$('#incoming-stock').value
    });
    const d=await api(`/api/planner?${params.toString()}`);
    $('#plan-title').textContent=`${d.store_id} / ${d.product_id}`;
    const status=$('#plan-status');status.textContent=d.status;status.className=`status-chip ${d.status.toLowerCase()}`;
    $('#recommended-order').textContent=fmt(d.recommended_order);
    $('#plan-summary').textContent=d.status==='REORDER'?'Available stock is at or below the reorder point. Replenishment is recommended.':d.status==='WATCH'?'Stock is above the reorder point but below the target level. Review upcoming replenishment.':'Available stock is currently above the target stock level.';
    $('#reorder-point').textContent=fmt(d.reorder_point,1);
    $('#safety-stock').textContent=fmt(d.safety_stock,1);
    $('#target-stock').textContent=fmt(d.target_stock,1);
    $('#available-stock').textContent=fmt(d.available,1);
    $('#mean-demand').textContent=fmt(d.mean_daily_demand,1);
    $('#days-cover').textContent=d.mean_daily_demand>0?`${fmt(d.available/d.mean_daily_demand,1)} d`:'—';
    const ratio=d.target_stock>0?Math.max(0,Math.min(100,d.available/d.target_stock*100)):0;
    $('#coverage-fill').style.width=`${ratio}%`;
    showToast(`Planner calculated · ${fmt(d.recommended_order)} units recommended.`);
  }catch(e){showToast(e.message);}finally{setBusy(btn,false);}
}
function renderBenchmark(d) {
  const paper=d.paper.reported_metrics;
  const best=d.models.find(x=>x.model==='XGBoost');
  const imp=d.xgboost_improvement_vs_paper_pct;
  $('#benchmark-summary').innerHTML=[
    ['PAPER MAPE',pct(paper.mape),'Linear Regression baseline'],
    ['STOKPINTAR MAPE',pct(best.mape),'XGBoost · same holdout'],
    ['MAE IMPROVEMENT',pct(imp.mae),'Lower error vs paper'],
    ['MSE IMPROVEMENT',pct(imp.mse),'Lower squared error vs paper']
  ].map((x,i)=>`<div class="benchmark-tile ${i>0?'good':''}"><span>${x[0]}</span><strong>${x[1]}</strong><small>${x[2]}</small></div>`).join('');
  const baseline=paper;
  const body=d.models.map(m=>{
    const bestClass=m.model==='XGBoost'?'best-row':'';
    const bestTag=m.model==='XGBoost'?'<span class="best-tag">BEST</span>':'';
    return `<tr class="${bestClass}"><td>${m.model}${bestTag}</td><td>${fmt(m.mae,2)}</td><td>${pct(m.mape)}</td><td>${fmt(m.mse,2)}</td><td>${fmt(m.r2,3)}</td></tr>`;
  }).join('');
  $('#model-table-body').innerHTML=body;
  const metrics=[['MAE',imp.mae],['MAPE',imp.mape],['MSE',imp.mse]];
  $('#improvement-bars').innerHTML=metrics.map(([name,value])=>`<div class="improve-item"><div class="improve-head"><span>${name} reduction</span><b>${value.toFixed(2)}%</b></div><div class="improve-track"><i style="width:${Math.max(0,Math.min(100,value*5))}%"></i></div></div>`).join('');
}
async function loadBenchmark() {
  if($('#model-table-body').dataset.loaded==='yes')return;
  try{const d=await api('/api/benchmark');renderBenchmark(d);$('#model-table-body').dataset.loaded='yes';}catch(e){showToast(e.message);}
}
async function estimateStock() {
  const btn=$('#estimate-stock');setBusy(btn,true);
  try{
    const d=await api(`/api/estimate-stock?season=${$('#estimate-season').value}&promo=${$('#estimate-promo').value}&units_sold=${$('#estimate-sales').value}`);
    $('#estimated-inventory').textContent=fmt(d.estimated_inventory,1);
    showToast('XGBoost inventory estimate generated.');
  }catch(e){showToast(e.message);}finally{setBusy(btn,false);}
}
async function loadData() {
  const store=$('#data-store').value||'all',product=$('#data-product').value||'all',search=$('#data-search').value||'';
  const d=await api(`/api/data?store=${store}&product=${product}&search=${encodeURIComponent(search)}&page=${DATA_PAGE}&page_size=15`);
  DATA_PAGES=d.pages;
  $('#data-count').textContent=`${fmt(d.total)} matching records`;
  $('#page-indicator').textContent=`Page ${d.page} / ${d.pages}`;
  $('#prev-page').disabled=d.page<=1;$('#next-page').disabled=d.page>=d.pages;
  $('#data-table-body').innerHTML=d.rows.length?d.rows.map(r=>`<tr><td>${r.Date}</td><td>${r['Store ID']}</td><td>${r['Product ID']}</td><td>${r.Category}</td><td>${fmt(r['Inventory Level'])}</td><td>${fmt(r['Units Sold'])}</td><td>${fmt(r['Units Ordered'])}</td><td>${fmt(r.Price,2)}</td><td>${fmt(r.Discount)}%</td><td>${r['Holiday/Promotion']?'YES':'NO'}</td><td>${r.Seasonality}</td></tr>`).join(''):'<tr><td colspan="11" class="table-loading">No matching records.</td></tr>';
  $('#export-link').href=`/api/export.csv?store=${store}&product=${product}`;
}
async function init() {
  initNavigation();
  try{
    META=await api('/api/meta');
    optionsFor($('#overview-store'),META.stores); optionsFor($('#forecast-store'),META.stores); optionsFor($('#planner-store'),META.stores); optionsFor($('#data-store'),META.stores,'All stores');
    optionsFor($('#overview-product'),META.products); optionsFor($('#forecast-product'),META.products); optionsFor($('#planner-product'),META.products); optionsFor($('#data-product'),META.products,'All products');
    $('#overview-store').value='S001';$('#overview-product').value='P0009';
    $('#forecast-store').value='S001';$('#forecast-product').value='P0009';
    $('#planner-store').value='S001';$('#planner-product').value='P0009';
    $('#date-stamp').textContent=`DATA WINDOW · ${META.dataset.start_date} — ${META.dataset.end_date}`;
    await loadOverview();
    await loadSnapshot();
    $('#run-forecast').addEventListener('click',loadForecast);
    $('#calculate-stock').addEventListener('click',calculatePlanner);
    $('#estimate-stock').addEventListener('click',estimateStock);
    $('#apply-overview').addEventListener('click',loadOverview);
    $('#refresh-btn').addEventListener('click',()=>{loadOverview();showToast('Dataset view refreshed.');});
    $('#notice-dismiss').addEventListener('click',()=>$('.data-notice').remove());
    $('#planner-store').addEventListener('change',loadSnapshot);$('#planner-product').addEventListener('change',loadSnapshot);
    $('#data-store').addEventListener('change',()=>{DATA_PAGE=1;loadData();});
    $('#data-product').addEventListener('change',()=>{DATA_PAGE=1;loadData();});
    let searchTimer;$('#data-search').addEventListener('input',()=>{clearTimeout(searchTimer);searchTimer=setTimeout(()=>{DATA_PAGE=1;loadData();},250);});
    $('#prev-page').addEventListener('click',()=>{DATA_PAGE=Math.max(1,DATA_PAGE-1);loadData();});
    $('#next-page').addEventListener('click',()=>{DATA_PAGE=Math.min(DATA_PAGES,DATA_PAGE+1);loadData();});
    $('#export-link').href='/api/export.csv';
    showToast('StokPintar Neural connected to your dataset.');
  }catch(e){console.error(e);showToast(`Startup error: ${e.message}`);}
}
document.addEventListener('DOMContentLoaded',init);
