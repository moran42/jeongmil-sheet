import * as api from './api.js';

/* ───────────────────────── 유틸 ───────────────────────── */
const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

const LS = {
  get(key, fallback) {
    try { const v = localStorage.getItem(key); return v == null ? fallback : JSON.parse(v); } catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* 용량 초과 등은 무시 */ }
  },
  del(key) { try { localStorage.removeItem(key); } catch { /* noop */ } },
};

const todayStr = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const WEEK = ['일', '월', '화', '수', '목', '금', '토'];
function fmtDate(s) {
  if (!s) return '';
  const [y, m, d] = s.split('-').map(Number);
  if (!y) return s;
  return `${m}/${d}(${WEEK[new Date(y, m - 1, d).getDay()]})`;
}

const I = {
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  alert: '<path d="M12 7.5v6M12 16.8v.01"/><circle cx="12" cy="12" r="9"/>',
  minus: '<path d="M6.5 12h11"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  back: '<path d="M15 5l-7 7 7 7"/>',
  more: '<circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>',
  download: '<path d="M12 4v11m0 0l-4-4m4 4l4-4M5 19.5h14"/>',
  sheet: '<rect x="5" y="3.5" width="14" height="17" rx="3"/><path d="M9 9h6M9 13h6M9 17h3"/>',
  list: '<path d="M9 6.5h10.5M9 12h10.5M9 17.5h10.5"/><path d="M4.5 6.5h.01M4.5 12h.01M4.5 17.5h.01"/>',
  edit: '<path d="M4 20h4L19 9a2.8 2.8 0 00-4-4L4 16v4z"/>',
  trash: '<path d="M5 7h14M10 7V4.5h4V7M7 7l1 12.5h8L17 7M10.5 11v5M13.5 11v5"/>',
  up: '<path d="M6 14.5l6-6 6 6"/>',
  down: '<path d="M6 9.5l6 6 6-6"/>',
  note: '<path d="M5 5h14v10.5H12L7.5 19.5v-4H5z"/>',
  car: '<path d="M4 14l1.7-5A2.5 2.5 0 018 7.3h8a2.5 2.5 0 012.3 1.7L20 14v4h-2.5v-1.5h-11V18H4z"/><circle cx="7.8" cy="14" r=".8"/><circle cx="16.2" cy="14" r=".8"/>',
  user: '<path d="M6 8l6 6 6-6"/>',
};
const icon = (name, cls = '') =>
  `<svg class="ic ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${I[name]}</svg>`;

/* ───────────────────────── 상태 ───────────────────────── */
const app = $('#app');

const S = {
  items: LS.get('sheet-items', []),
  vehicles: LS.get('sheet-vehicles', []),
  notes: LS.get('sheet-notes', {}), // vehicleId -> [{item_id, note}] (서버 기준, 목록 표시용)
  cells: {}, // vehicleId -> { itemId: {status, value_text, note} }
  vid: null,
  q: '',
  filter: 'all',
  hideDone: false,
  netError: false,
  save: 'saved',
};
let viewToken = 0;
let homeScroll = 0;
let observer = null;

const STATUS_LABEL = { ok: '정상', ng: '이상', na: '해당없음' };

const sectionsOf = (items) => {
  const map = new Map();
  for (const it of items) {
    if (!map.has(it.section)) map.set(it.section, { name: it.section, hint: it.section_hint || '', items: [] });
    const sec = map.get(it.section);
    if (!sec.hint && it.section_hint) sec.hint = it.section_hint;
    sec.items.push(it);
  }
  return [...map.values()];
};

const getCell = (vid, iid) => S.cells[vid]?.[iid] ?? { status: null, value_text: '', note: '' };
function setCell(vid, iid, patch) {
  S.cells[vid] ??= {};
  S.cells[vid][iid] = { ...getCell(vid, iid), ...patch };
}

function countsFor(vid) {
  let done = 0; let ng = 0;
  for (const it of S.items) {
    const st = getCell(vid, it.id).status;
    if (st) done += 1;
    if (st === 'ng') ng += 1;
  }
  return { done, ng, total: S.items.length };
}

function syncVehicleCounts(vid) {
  const v = S.vehicles.find((x) => x.id === vid);
  if (!v) return;
  const c = countsFor(vid);
  v.done_items = c.done; v.ng_items = c.ng; v.total_items = c.total;
  LS.set('sheet-vehicles', S.vehicles);
}

/* ───────────────────────── 토스트 / 바텀시트 ───────────────────────── */
let toastTimer = 0;
function toast(message, { action, onAction, ms = 3200 } = {}) {
  const el = $('#toast');
  el.innerHTML = `<span>${esc(message)}</span>${action ? `<button type="button">${esc(action)}</button>` : ''}`;
  el.classList.add('show');
  const btn = $('button', el);
  if (btn) btn.onclick = () => { onAction?.(); el.classList.remove('show'); };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), ms);
}

const dlg = $('#sheet');
function openSheet(html, onMount) {
  dlg.innerHTML = `<div class="grab"></div><div class="sheet-in">${html}</div>`;
  if (!dlg.open) dlg.showModal();
  dlg.scrollTop = 0;
  onMount?.(dlg);
}
function closeSheet() { if (dlg.open) dlg.close(); }
dlg.addEventListener('click', (e) => { if (e.target === dlg) closeSheet(); });
dlg.addEventListener('close', () => { dlg.innerHTML = ''; });

function confirmSheet({ title, body, ok = '확인', danger = false }) {
  return new Promise((resolve) => {
    openSheet(`
      <h2>${esc(title)}</h2>
      <p class="muted" style="margin:-4px 0 18px;white-space:pre-wrap">${esc(body)}</p>
      <div class="actions row">
        <button type="button" class="btn ghost" data-r="0">취소</button>
        <button type="button" class="btn ${danger ? 'danger' : ''}" data-r="1">${esc(ok)}</button>
      </div>`, (d) => {
      let settled = false;
      const done = (v) => { if (!settled) { settled = true; resolve(v); } };
      $$('[data-r]', d).forEach((b) => b.addEventListener('click', () => { done(b.dataset.r === '1'); closeSheet(); }));
      d.addEventListener('close', () => done(false), { once: true });
    });
  });
}

/* ───────────────────────── 저장 대기열(오프라인 대응) ───────────────────────── */
const OUTBOX_KEY = 'sheet-outbox-v1';
let outbox = LS.get(OUTBOX_KEY, {});
let flushing = false;
let flushTimer = 0;
let retryTimer = 0;
let persistTimers = {};

const pendingCount = () => Object.keys(outbox).length;

function setSave(state) {
  S.save = state;
  const bar = $('#savebar');
  if (!bar) return;
  const n = pendingCount();
  const text = {
    saved: '저장됨',
    saving: '저장 중…',
    pending: '변경 사항 저장 대기',
    offline: `오프라인 · ${n}건 대기 (연결되면 자동 저장)`,
    error: `저장 실패 · 자동 재시도 중 (${n}건)`,
  }[state];
  bar.dataset.s = state;
  bar.innerHTML = `<span class="dot"></span><span>${text}</span>`;
}

function persistCells(vid) {
  clearTimeout(persistTimers[vid]);
  persistTimers[vid] = setTimeout(() => LS.set(`sheet-res-${vid}`, S.cells[vid] ?? {}), 250);
}

function queueCell(vid, iid) {
  const c = getCell(vid, iid);
  outbox[`${vid}:${iid}`] = {
    vehicle_id: vid, item_id: iid, status: c.status, value_text: c.value_text, note: c.note, t: Date.now(),
  };
  LS.set(OUTBOX_KEY, outbox);
  persistCells(vid);
  setSave('pending');
  scheduleFlush();
}

function scheduleFlush(delay = 500) {
  clearTimeout(flushTimer);
  flushTimer = setTimeout(flush, delay);
}

const toRow = (e) => ({
  vehicle_id: e.vehicle_id, item_id: e.item_id, status: e.status, value_text: e.value_text, note: e.note,
});
const isPermanent = (err) => err.status >= 400 && err.status < 500 && ![401, 403, 408, 429].includes(err.status);

async function flush() {
  if (flushing) return;
  const entries = Object.entries(outbox);
  if (!entries.length) { setSave('saved'); return; }
  if (!navigator.onLine) { setSave('offline'); return; }

  flushing = true;
  setSave('saving');
  let discarded = 0;
  try {
    for (let i = 0; i < entries.length; i += 100) {
      const chunk = entries.slice(i, i + 100);
      const clear = (k, e) => { if (outbox[k] && outbox[k].t === e.t) delete outbox[k]; };
      try {
        await api.upsertResults(chunk.map(([, e]) => toRow(e)));
        chunk.forEach(([k, e]) => clear(k, e));
      } catch (err) {
        if (!isPermanent(err)) throw err;
        // 한 건 때문에 전체가 막히지 않도록 개별 재시도 (삭제된 차량 등은 버림)
        for (const [k, e] of chunk) {
          try {
            await api.upsertResults([toRow(e)]);
            clear(k, e);
          } catch (inner) {
            if (!isPermanent(inner)) throw inner;
            clear(k, e);
            discarded += 1;
          }
        }
      }
      LS.set(OUTBOX_KEY, outbox);
    }
  } catch (err) {
    LS.set(OUTBOX_KEY, outbox);
    flushing = false;
    setSave(err.network || !navigator.onLine ? 'offline' : 'error');
    clearTimeout(retryTimer);
    retryTimer = setTimeout(flush, 5000);
    return;
  }
  flushing = false;
  if (discarded) toast(`삭제된 차량의 입력 ${discarded}건은 저장하지 않았습니다.`);
  if (pendingCount()) scheduleFlush(100); else setSave('saved');
}

window.addEventListener('online', () => { flush(); refreshCurrent(); });
window.addEventListener('offline', () => setSave(pendingCount() ? 'offline' : 'saved'));
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') { flush(); refreshCurrent(); }
});

/* ───────────────────────── 데이터 로딩 ───────────────────────── */
async function loadItems() {
  try { S.items = await api.listItems(); LS.set('sheet-items', S.items); S.netError = false; } catch { S.netError = true; }
}
async function loadVehicles() {
  try { S.vehicles = await api.listVehicles(); LS.set('sheet-vehicles', S.vehicles); S.netError = false; } catch { S.netError = true; return; }
  try {
    const map = {};
    for (const r of await api.listNotedResults()) (map[r.vehicle_id] ??= []).push({ item_id: r.item_id, note: r.note });
    S.notes = map;
    LS.set('sheet-notes', map);
  } catch { /* 특이사항 표시만 건너뜁니다 */ }
}

// 차량 목록에 보여줄 특이사항: 차량 메모 + 항목별 메모(이 기기에서 연 차량은 최신 입력값 기준)
function remarksFor(v) {
  const parts = [];
  const vnote = (v.note ?? '').trim();
  if (vnote) parts.push(vnote);
  const own = S.cells[v.id];
  const byItem = new Map();
  if (own) for (const [iid, c] of Object.entries(own)) byItem.set(iid, c.note);
  else for (const n of S.notes[v.id] ?? []) byItem.set(n.item_id, n.note);
  for (const it of S.items) {
    const n = (byItem.get(it.id) ?? '').trim();
    if (n) parts.push(`${it.part || it.criteria}: ${n}`);
  }
  return parts.map((t) => t.replace(/\s+/g, ' ')).join(' · ');
}
async function loadResults(vid) {
  S.cells[vid] ??= LS.get(`sheet-res-${vid}`, {});
  try {
    const rows = await api.listResults(vid);
    const map = {};
    for (const r of rows) map[r.item_id] = { status: r.status, value_text: r.value_text, note: r.note };
    for (const e of Object.values(outbox)) {
      if (e.vehicle_id === vid) map[e.item_id] = { status: e.status, value_text: e.value_text, note: e.note };
    }
    S.cells[vid] = map;
    LS.set(`sheet-res-${vid}`, map);
    return true;
  } catch { return false; }
}

const editingNow = () => dlg.open || ['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName);

async function refreshCurrent() {
  if (editingNow()) return;
  const token = viewToken;
  const hash = location.hash || '#/';
  if (hash.startsWith('#/v/')) {
    const vid = hash.slice(4);
    await Promise.all([loadItems(), loadResults(vid)]);
    if (token !== viewToken || editingNow()) return;
    const sc = window.scrollY;
    renderSections();
    window.scrollTo(0, sc);
    patchProgress();
  } else if (hash === '#/items') {
    await loadItems();
    if (token === viewToken && !editingNow()) renderItemsList();
  } else {
    await Promise.all([loadItems(), loadVehicles()]);
    if (token === viewToken && !editingNow()) renderHome(true);
  }
}

/* ───────────────────────── 라우팅 ───────────────────────── */
function navHtml(active) {
  return `<nav class="nav" aria-label="주 메뉴"><div class="nav-in">
    <a href="#/" ${active === 'home' ? 'aria-current="page"' : ''}>${icon('sheet')}점검</a>
    <a href="#/items" ${active === 'items' ? 'aria-current="page"' : ''}>${icon('list')}항목</a>
  </div></nav>`;
}

function cleanupView() {
  observer?.disconnect();
  observer = null;
  S.vid = null;
}

async function route() {
  viewToken += 1;
  const token = viewToken;
  const hash = location.hash || '#/';
  cleanupView();
  if (hash.startsWith('#/v/')) await showVehicle(decodeURIComponent(hash.slice(4)), token);
  else if (hash === '#/items') await showItems(token);
  else await showHome(token);
}
window.addEventListener('hashchange', route);

/* ───────────────────────── 홈 ───────────────────────── */
const isComplete = (v) => v.total_items > 0 && v.done_items >= v.total_items;
const isIdle = (v) => !isComplete(v) && !(v.done_items > 0);
const isDoing = (v) => !isComplete(v) && v.done_items > 0;
const VGROUPS = [
  { key: 'doing', label: '진행 중', test: isDoing },
  { key: 'idle', label: '미진행', test: isIdle },
  { key: 'done', label: '완료', test: isComplete },
];

async function showHome(token) {
  const target = homeScroll; // 렌더 중 스크롤 이벤트에 덮어써지기 전에 기억
  if (!S.vehicles.length) app.innerHTML = '<div class="skeleton"><i></i><i></i><i></i></div>';
  else { renderHome(); window.scrollTo(0, target); }
  await Promise.all([loadItems(), loadVehicles()]);
  if (token !== viewToken) return;
  renderHome();
  window.scrollTo(0, target);
}

function renderHome(keepScroll = false) {
  const sc = window.scrollY;
  const total = S.vehicles.length;
  const complete = S.vehicles.filter(isComplete).length;
  const issues = S.vehicles.filter((v) => v.ng_items > 0).length;
  app.innerHTML = `
    <header class="hero">
      <div class="hero-top">
        <div><p class="eyebrow">정밀 점검</p><h1>점검시트</h1></div>
        <button class="icon-btn light" data-action="export" aria-label="CSV로 내보내기">${icon('download')}</button>
      </div>
      <div class="stats">
        <div class="stat"><b>${total}</b><span>전체 차량</span></div>
        <div class="stat"><b>${complete}</b><span>점검 완료</span></div>
        <div class="stat warn"><b>${issues}</b><span>이상 있음</span></div>
      </div>
    </header>
    ${S.netError ? `<div class="banner"><span>서버에 연결하지 못했습니다. 저장된 목록을 보여드려요.</span><button class="btn sm ghost" data-action="retry">다시 시도</button></div>` : ''}
    <main class="home-main">
      <label class="searchbar">${icon('search')}<input id="q" type="search" inputmode="search" autocomplete="off" placeholder="차량 번호 · 지역 검색" value="${esc(S.q)}"></label>
      <div class="chips" role="group" aria-label="필터">
        ${[['all', '전체'], ['idle', '미진행'], ['doing', '진행 중'], ['done', '완료'], ['issue', '이상']]
    .map(([k, label]) => `<button class="chip" data-action="filter" data-filter="${k}" aria-pressed="${S.filter === k}">${label}</button>`).join('')}
      </div>
      <div id="vlist"></div>
    </main>
    <button class="fab" data-action="add-vehicle">${icon('plus')}차량 추가</button>
    ${navHtml('home')}`;
  renderVehicleList();
  if (keepScroll) window.scrollTo(0, sc);
}

function vcardHtml(v) {
  const pct = v.total_items ? Math.round((v.done_items / v.total_items) * 100) : 0;
  const cls = v.ng_items > 0 ? 'issue' : isComplete(v) ? 'full' : '';
  const remarks = remarksFor(v);
  return `<li><a class="vcard" href="#/v/${encodeURIComponent(v.id)}">
      <div class="ring ${cls}" style="--p:${pct}"><span>${pct}%</span></div>
      <div class="vmain"><b class="vno">${esc(v.body_no)}</b>
        <span class="vmeta">${esc(v.region || '지역 미입력')} · ${esc(fmtDate(v.inspected_on))}</span>
        ${remarks ? `<p class="vremark">${icon('note')}<span><em>특이사항</em> ${esc(remarks)}</span></p>` : ''}</div>
      <div class="vbadges">
        ${v.ng_items > 0 ? `<span class="badge ng">이상 ${v.ng_items}</span>` : ''}
        ${isComplete(v) ? '<span class="badge ok">완료</span>' : `<span class="muted">${v.done_items}/${v.total_items}</span>`}
      </div></a></li>`;
}

function renderVehicleList() {
  const q = S.q.trim().toLowerCase();
  const list = S.vehicles.filter((v) => {
    if (q && !`${v.body_no} ${v.region}`.toLowerCase().includes(q)) return false;
    if (S.filter === 'idle') return isIdle(v);
    if (S.filter === 'doing') return isDoing(v);
    if (S.filter === 'done') return isComplete(v);
    if (S.filter === 'issue') return v.ng_items > 0;
    return true;
  });
  const el = $('#vlist');
  if (!el) return;
  if (!list.length) {
    el.innerHTML = `<div class="empty">
      <div class="emoji">${S.vehicles.length ? '🔍' : '🚗'}</div>
      <h3>${S.vehicles.length ? '조건에 맞는 차량이 없어요' : '아직 등록된 차량이 없어요'}</h3>
      <p>${S.vehicles.length ? '검색어나 필터를 바꿔 보세요.' : '차량 번호(Body No.)를 추가하면 바로 점검을 시작할 수 있어요.'}</p>
      ${S.vehicles.length ? '' : `<button class="btn" data-action="add-vehicle">${icon('plus')}차량 추가</button>`}
    </div>`;
    return;
  }
  el.innerHTML = VGROUPS.map((g) => {
    const rows = list.filter(g.test);
    if (!rows.length) return '';
    return `<section class="vsec" data-group="${g.key}" aria-label="${g.label}">
      <h2 class="vsec-h"><span class="dot"></span>${g.label}<b>${rows.length}</b></h2>
      <ul class="vlist">${rows.map(vcardHtml).join('')}</ul>
    </section>`;
  }).join('');
}

/* ───────────────────────── 차량 추가 / 수정 ───────────────────────── */
const parseBodyNos = (text) => {
  const seen = new Set();
  const out = [];
  for (const raw of text.split(/[\n,;，]+/)) {
    const v = raw.trim();
    if (v && !seen.has(v.toLowerCase())) { seen.add(v.toLowerCase()); out.push(v); }
  }
  return out;
};

function regionOptions() {
  const set = new Set(S.vehicles.map((v) => v.region).filter(Boolean));
  const last = LS.get('sheet-last-region', '');
  if (last) set.add(last);
  return [...set];
}

function openAddVehicle() {
  openSheet(`
    <h2>차량 추가</h2>
    <form id="addForm" autocomplete="off">
      <div class="field">
        <label for="bn">차량 번호 (Body No.)</label>
        <textarea id="bn" rows="4" required placeholder="한 줄에 한 대씩 입력하거나 쉼표로 구분하세요&#10;예) KMHXX001&#10;KMHXX002" autocapitalize="characters" spellcheck="false"></textarea>
        <small id="bnCount">0대</small>
      </div>
      <div class="field two">
        <div><label class="lab" for="rg">지역</label>
          <input id="rg" list="regions" maxlength="40" placeholder="예) 울산" value="${esc(LS.get('sheet-last-region', ''))}">
          <datalist id="regions">${regionOptions().map((r) => `<option value="${esc(r)}">`).join('')}</datalist></div>
        <div><label class="lab" for="dt">점검일</label>
          <input id="dt" type="date" required value="${todayStr()}"></div>
      </div>
      <div class="actions"><button class="btn wide" id="addBtn" disabled>추가하고 시작</button></div>
    </form>`, (d) => {
    const ta = $('#bn', d);
    const btn = $('#addBtn', d);
    const count = $('#bnCount', d);
    ta.addEventListener('input', () => {
      const n = parseBodyNos(ta.value).length;
      count.textContent = `${n}대`;
      btn.disabled = n === 0;
      btn.textContent = n > 1 ? `${n}대 추가` : '추가하고 시작';
    });
    $('#addForm', d).addEventListener('submit', async (e) => {
      e.preventDefault();
      const nos = parseBodyNos(ta.value);
      if (!nos.length) return;
      const region = $('#rg', d).value.trim();
      btn.disabled = true; btn.textContent = '추가 중…';
      try {
        const res = await api.addVehicles(nos, region, $('#dt', d).value || todayStr());
        LS.set('sheet-last-region', region);
        closeSheet();
        await loadVehicles();
        const added = res?.added ?? [];
        const skipped = res?.skipped ?? [];
        if (added.length === 1 && !skipped.length) { location.hash = `#/v/${added[0].id}`; return; }
        if (!added.length) toast(`이미 등록된 번호입니다: ${skipped.join(', ')}`, { ms: 4500 });
        else if (location.hash.startsWith('#/v/') && added.length) { location.hash = `#/v/${added[0].id}`; }
        else toast(`${added.length}대 추가${skipped.length ? ` · 중복 ${skipped.length}대 제외` : ''}`);
        if (location.hash === '' || location.hash === '#/') renderHome(true);
      } catch (err) {
        btn.disabled = false; btn.textContent = '다시 시도';
        toast(err.network ? '오프라인에서는 차량을 추가할 수 없어요. 연결 후 다시 시도하세요.' : err.message, { ms: 4500 });
      }
    });
    setTimeout(() => ta.focus(), 120);
  });
}

function openEditVehicle(v) {
  openSheet(`
    <h2>차량 정보 수정</h2>
    <form id="evForm" autocomplete="off">
      <div class="field"><label for="ebn">차량 번호 (Body No.)</label>
        <input id="ebn" required maxlength="40" value="${esc(v.body_no)}" autocapitalize="characters" spellcheck="false"></div>
      <div class="field two">
        <div><label class="lab" for="erg">지역</label><input id="erg" list="regions" maxlength="40" value="${esc(v.region)}">
          <datalist id="regions">${regionOptions().map((r) => `<option value="${esc(r)}">`).join('')}</datalist></div>
        <div><label class="lab" for="edt">점검일</label><input id="edt" type="date" required value="${esc(v.inspected_on)}"></div>
      </div>
      <div class="field"><label for="eno">차량 메모</label>
        <textarea id="eno" rows="2" maxlength="500" style="min-height:70px" placeholder="차량 전체에 대한 메모">${esc(v.note ?? '')}</textarea></div>
      <div class="actions"><button class="btn wide" id="evBtn">저장</button></div>
    </form>`, (d) => {
    $('#evForm', d).addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = $('#evBtn', d);
      btn.disabled = true;
      try {
        await api.updateVehicle(v.id, {
          body_no: $('#ebn', d).value.trim(),
          region: $('#erg', d).value.trim(),
          inspected_on: $('#edt', d).value,
          note: $('#eno', d).value,
        });
        closeSheet();
        await loadVehicles();
        if (S.vid === v.id) mountVehicleHeader();
        toast('저장했습니다.');
      } catch (err) {
        btn.disabled = false;
        toast(err.code === '23505' ? '이미 있는 차량 번호입니다.' : err.network ? '오프라인에서는 수정할 수 없어요.' : err.message, { ms: 4000 });
      }
    });
  });
}

function openSwitcher() {
  const render = (q = '') => {
    const list = S.vehicles.filter((v) => `${v.body_no} ${v.region}`.toLowerCase().includes(q.toLowerCase()));
    return list.map((v) => {
      const pct = v.total_items ? Math.round((v.done_items / v.total_items) * 100) : 0;
      const cls = v.ng_items > 0 ? 'issue' : isComplete(v) ? 'full' : '';
      return `<li><button class="pick ${v.id === S.vid ? 'cur' : ''}" data-go="${esc(v.id)}">
        <div class="ring ${cls}" style="--p:${pct}"><span>${pct}%</span></div>
        <div class="vmain"><b class="vno" style="font-size:15px">${esc(v.body_no)}</b><span class="vmeta">${esc(v.region || '지역 미입력')} · ${esc(fmtDate(v.inspected_on))}</span></div>
        ${v.ng_items > 0 ? `<span class="badge ng">이상 ${v.ng_items}</span>` : ''}</button></li>`;
    }).join('') || '<li class="muted" style="padding:14px">검색 결과가 없습니다.</li>';
  };
  openSheet(`
    <h2>차량 이동</h2>
    <label class="searchbar" style="box-shadow:none;background:var(--surface-2);height:46px">${icon('search')}<input id="sq" type="search" placeholder="차량 번호 검색" autocomplete="off"></label>
    <ul class="pick-list" id="pl">${render()}</ul>
    <div class="actions" style="margin-top:14px"><button class="btn ghost wide" id="swAdd">${icon('plus')}새 차량 번호 추가</button></div>`, (d) => {
    const pl = $('#pl', d);
    $('#sq', d).addEventListener('input', (e) => { pl.innerHTML = render(e.target.value); });
    pl.addEventListener('click', (e) => {
      const b = e.target.closest('[data-go]');
      if (!b) return;
      closeSheet();
      location.hash = `#/v/${b.dataset.go}`;
    });
    $('#swAdd', d).addEventListener('click', () => { closeSheet(); setTimeout(openAddVehicle, 60); });
  });
}

/* ───────────────────────── 차량 시트 ───────────────────────── */
async function showVehicle(vid, token) {
  app.innerHTML = '<div class="skeleton"><i></i><i></i><i></i></div>';
  if (!S.items.length || !S.vehicles.length) await Promise.all([loadItems(), S.vehicles.length ? 0 : loadVehicles()]);
  if (token !== viewToken) return;
  let v = S.vehicles.find((x) => x.id === vid);
  if (!v) {
    try {
      v = await api.getVehicle(vid);
      if (v) S.vehicles.unshift(v);
    } catch { /* 아래에서 처리 */ }
  }
  if (token !== viewToken) return;
  if (!v) { toast('차량을 찾을 수 없어요.'); location.hash = '#/'; return; }

  S.vid = vid;
  S.hideDone = false;
  S.cells[vid] ??= LS.get(`sheet-res-${vid}`, {});
  mountVehicle();
  window.scrollTo(0, 0);
  const ok = await loadResults(vid);
  if (token !== viewToken) return;
  if (ok) { renderSections(); patchProgress(); }
  else toast('서버에서 최신 값을 불러오지 못했어요. 저장된 값을 보여드려요.');
}

const currentVehicle = () => S.vehicles.find((x) => x.id === S.vid);

function mountVehicle() {
  app.innerHTML = `
    <header class="vhead" id="vhead"></header>
    <main class="secs" id="secs"></main>
    <div class="savebar" id="savebar" data-s="saved"></div>`;
  mountVehicleHeader();
  renderSections();
  patchProgress();
  setSave(pendingCount() ? (navigator.onLine ? 'pending' : 'offline') : 'saved');
  if (pendingCount()) scheduleFlush(300);
  observeSections();
  $('.tab')?.classList.add('active');
}

function mountVehicleHeader() {
  const v = currentVehicle();
  const head = $('#vhead');
  if (!v || !head) return;
  const secs = sectionsOf(S.items);
  head.innerHTML = `
    <div class="vbar">
      <button class="icon-btn" data-action="back" aria-label="목록으로">${icon('back')}</button>
      <button class="vtitle" data-action="switch" aria-label="차량 이동">
        <span class="vno">${esc(v.body_no)}</span>
        <small>${esc(v.region || '지역 미입력')} · ${esc(fmtDate(v.inspected_on))} ▾</small>
      </button>
      <button class="icon-btn" data-action="vmenu" aria-label="더보기">${icon('more')}</button>
    </div>
    <div class="vprog">
      <div class="bar" id="bar"><i></i></div>
      <span class="badge ng" id="ngBadge" hidden></span>
      <span class="progtext" id="progText"></span>
    </div>
    <nav class="tabs" id="tabs" aria-label="구분 바로가기">
      ${secs.map((s, i) => `<button class="tab" data-action="goto" data-sec="${i}" data-name="${esc(s.name)}">${esc(s.name)} <em></em></button>`).join('')}
    </nav>`;
  requestAnimationFrame(() => {
    document.documentElement.style.setProperty('--head-h', `${head.offsetHeight}px`);
  });
  patchProgress();
}

function cardHtml(vid, it) {
  const c = getCell(vid, it.id);
  const hasNote = !!c.note;
  const open = c.status === 'ng' || hasNote;
  return `<article class="card ${open ? 'note-open' : ''}" data-item="${it.id}" data-state="${c.status ?? 'none'}">
    ${it.part
    ? `<h4 class="part">${esc(it.part)}</h4><p class="crit">${esc(it.criteria)}</p>`
    : `<p class="crit main">${esc(it.criteria)}</p>`}
    ${it.expected ? `<div class="expect"><span>기대 상태</span><b>${esc(it.expected)}</b></div>` : ''}
    ${it.kind === 'version' ? `<div class="valrow">
      <input data-field="value_text" inputmode="text" placeholder="확인된 버전/값 입력" maxlength="300" value="${esc(c.value_text)}" aria-label="확인된 값">
      <button class="btn ghost sm" data-action="same" style="min-height:44px">기준과 동일</button></div>` : ''}
    ${it.kind === 'value' ? `<div class="valrow">
      <input data-field="value_text" inputmode="decimal" placeholder="보정값 입력" maxlength="300" value="${esc(c.value_text)}" aria-label="보정값"></div>` : ''}
    <div class="ctrl">
      <div class="seg" role="group" aria-label="점검 결과">
        ${['ok', 'ng', 'na'].map((s) => `<button data-action="set" data-status="${s}" aria-pressed="${c.status === s}">${s === 'ok' ? icon('check') : s === 'ng' ? icon('alert') : icon('minus')}${STATUS_LABEL[s]}</button>`).join('')}
      </div>
      <button class="memo-btn ${hasNote ? 'has' : ''}" data-action="note" aria-label="메모">${icon('note')}</button>
    </div>
    <div class="notebox"><textarea data-field="note" rows="2" maxlength="500" placeholder="이상 내용 / 메모">${esc(c.note)}</textarea></div>
  </article>`;
}

function renderSections() {
  const el = $('#secs');
  const vid = S.vid;
  if (!el || !vid) return;
  const secs = sectionsOf(S.items);
  if (!secs.length) {
    el.innerHTML = `<div class="empty"><div class="emoji">📝</div><h3>점검 항목이 없어요</h3><p>‘항목’ 탭에서 점검 항목을 추가하세요.</p><a class="btn" href="#/items">항목 추가하러 가기</a></div>`;
    return;
  }
  el.innerHTML = secs.map((s, i) => {
    let lastGroup = null;
    const body = s.items.map((it) => {
      const g = it.group_label || '';
      const head = g && g !== lastGroup ? `<h3 class="grp">${esc(g)}</h3>` : '';
      lastGroup = g;
      return head + cardHtml(vid, it);
    }).join('');
    return `<section class="section" id="sec-${i}" data-section="${esc(s.name)}">
      <div class="sec-head"><div><h2>${esc(s.name)}</h2>${s.hint ? `<p>${esc(s.hint)}</p>` : ''}</div>
        <button class="btn ghost sm" data-action="sec-ok" data-sec="${i}">비어있는 칸 모두 정상</button></div>
      <div class="cards">${body}</div></section>`;
  }).join('');
  if (S.hideDone) applyHideDone();
  observeSections();
}

function applyHideDone() {
  $$('.card', $('#secs')).forEach((c) => { c.hidden = S.hideDone && c.dataset.state !== 'none'; });
}

function patchCard(iid) {
  const card = $(`.card[data-item="${iid}"]`);
  if (!card) return;
  const c = getCell(S.vid, iid);
  card.dataset.state = c.status ?? 'none';
  $$('.seg button', card).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.status === c.status)));
  const memo = $('.memo-btn', card);
  memo.classList.toggle('has', !!c.note);
  if (c.status === 'ng' || c.note) card.classList.add('note-open');
  const val = $('[data-field="value_text"]', card);
  if (val && val !== document.activeElement) val.value = c.value_text;
  const ta = $('[data-field="note"]', card);
  if (ta && ta !== document.activeElement) ta.value = c.note;
}

function patchProgress() {
  const vid = S.vid;
  if (!vid) return;
  const { done, ng, total } = countsFor(vid);
  syncVehicleCounts(vid);
  const pct = total ? Math.round((done / total) * 100) : 0;
  const bar = $('#bar');
  if (bar) { bar.classList.toggle('full', total > 0 && done >= total); $('i', bar).style.width = `${pct}%`; }
  const pt = $('#progText'); if (pt) pt.textContent = `${done}/${total}`;
  const nb = $('#ngBadge');
  if (nb) { nb.hidden = ng === 0; nb.textContent = `이상 ${ng}`; }
  sectionsOf(S.items).forEach((s, i) => {
    const tab = $(`.tab[data-sec="${i}"]`);
    if (!tab) return;
    let d = 0; let n = 0;
    for (const it of s.items) {
      const st = getCell(vid, it.id).status;
      if (st) d += 1;
      if (st === 'ng') n += 1;
    }
    $('em', tab).textContent = `${d}/${s.items.length}`;
    tab.classList.toggle('full', d === s.items.length && n === 0);
    tab.classList.toggle('issue', n > 0);
  });
}

function observeSections() {
  observer?.disconnect();
  const secs = $$('.section');
  if (!secs.length) return;
  observer = new IntersectionObserver((entries) => {
    for (const en of entries) {
      if (!en.isIntersecting) continue;
      const idx = en.target.id.replace('sec-', '');
      $$('.tab').forEach((t) => t.classList.toggle('active', t.dataset.sec === idx));
      $(`.tab[data-sec="${idx}"]`)?.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
    }
  }, { rootMargin: `-${(parseInt(getComputedStyle(document.documentElement).getPropertyValue('--head-h')) || 150) + 10}px 0px -65% 0px` });
  secs.forEach((s) => observer.observe(s));
}

function setStatus(iid, next) {
  const vid = S.vid;
  const prev = getCell(vid, iid).status;
  const status = prev === next ? null : next;
  setCell(vid, iid, { status });
  queueCell(vid, iid);
  patchCard(iid);
  patchProgress();
  navigator.vibrate?.(8);
}

/* ───────────────────────── 항목 편집 탭 ───────────────────────── */
async function showItems(token) {
  app.innerHTML = `
    <header class="page-head"><h1>점검 항목</h1>
      <p>여기서 바꾼 항목은 모든 차량의 시트에 적용돼요.</p></header>
    <main class="items-main" id="itemsMain"></main>
    ${navHtml('items')}`;
  renderItemsList();
  await loadItems();
  if (token !== viewToken) return;
  renderItemsList();
}

function renderItemsList() {
  const el = $('#itemsMain');
  if (!el) return;
  const secs = sectionsOf(S.items);
  el.innerHTML = secs.map((s) => `
    <section>
      <div class="sec-head"><div><h2>${esc(s.name)}</h2>${s.hint ? `<p>${esc(s.hint)}</p>` : ''}</div></div>
      ${s.items.map((it, idx) => `
        <div class="irow" data-item="${it.id}">
          <div class="txt"><div class="t">${esc(it.part || it.criteria.split('\n')[0])}</div>
            <div class="s">${esc([it.group_label, it.part ? it.criteria : '', it.expected && `기대: ${it.expected}`].filter(Boolean).join(' · '))}</div></div>
          <button class="icon-btn" data-action="move-up" ${idx === 0 ? 'disabled' : ''} aria-label="위로">${icon('up')}</button>
          <button class="icon-btn" data-action="move-down" ${idx === s.items.length - 1 ? 'disabled' : ''} aria-label="아래로">${icon('down')}</button>
          <button class="icon-btn" data-action="edit-item" aria-label="수정">${icon('edit')}</button>
        </div>`).join('')}
      <button class="btn ghost wide addrow" data-action="add-item" data-section="${esc(s.name)}">${icon('plus')}${esc(s.name)}에 항목 추가</button>
    </section>`).join('') + `
    <button class="btn wide" data-action="add-item" data-section="">${icon('plus')}새 구분 추가</button>`;
}

function openItemForm(item, presetSection = '') {
  const isNew = !item;
  const secs = sectionsOf(S.items);
  const it = item ?? { section: presetSection, section_hint: secs.find((s) => s.name === presetSection)?.hint ?? '', group_label: '', part: '', criteria: '', expected: '', kind: 'check' };
  openSheet(`
    <h2>${isNew ? '항목 추가' : '항목 수정'}</h2>
    <form id="itForm" autocomplete="off">
      <div class="field"><label for="isec">구분</label>
        <input id="isec" list="secList" required maxlength="60" value="${esc(it.section)}" placeholder="예) USM 점검, RSPA">
        <datalist id="secList">${secs.map((s) => `<option value="${esc(s.name)}">`).join('')}</datalist>
        <small>새 이름을 입력하면 새로운 구분이 만들어져요.</small></div>
      <div class="field"><label for="ihint">구분 설명 (선택)</label>
        <input id="ihint" maxlength="80" value="${esc(it.section_hint)}" placeholder="예) 설정 › 차량 › 운전자 보조"></div>
      <div class="field two">
        <div><label class="lab" for="igrp">소제목 (선택)</label><input id="igrp" maxlength="80" value="${esc(it.group_label)}" placeholder="예) 3. 주행"></div>
        <div><label class="lab" for="ipart">부품구분 (선택)</label><input id="ipart" maxlength="80" value="${esc(it.part)}" placeholder="예) 전방레이더"></div>
      </div>
      <div class="field"><label for="icri">기준</label>
        <textarea id="icri" required maxlength="600" style="min-height:90px" placeholder="점검 기준을 입력하세요">${esc(it.criteria)}</textarea></div>
      <div class="field"><label for="iexp">시동 OFF/ON 후 상태 (선택)</label>
        <input id="iexp" maxlength="300" value="${esc(it.expected)}" placeholder="예) 이전, Default On"></div>
      <div class="field"><span class="lab">입력 방식</span>
        <div class="radio">
          <label><input type="radio" name="kind" value="check" ${!['version', 'value'].includes(it.kind) ? 'checked' : ''}><span>체크만</span></label>
          <label><input type="radio" name="kind" value="version" ${it.kind === 'version' ? 'checked' : ''}><span>값 입력 + 기준과 동일</span></label>
          <label><input type="radio" name="kind" value="value" ${it.kind === 'value' ? 'checked' : ''}><span>값 입력만 (보정값)</span></label>
        </div></div>
      <div class="actions ${isNew ? '' : 'row'}">
        ${isNew ? '' : '<button type="button" class="btn danger" id="iDel">삭제</button>'}
        <button class="btn" id="iSave">저장</button>
      </div>
    </form>`, (d) => {
    $('#isec', d).addEventListener('change', (e) => {
      const hit = secs.find((s) => s.name === e.target.value.trim());
      if (hit && !$('#ihint', d).value) $('#ihint', d).value = hit.hint;
    });
    $('#itForm', d).addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = $('#iSave', d);
      btn.disabled = true;
      const section = $('#isec', d).value.trim();
      const row = {
        section,
        section_hint: $('#ihint', d).value.trim(),
        group_label: $('#igrp', d).value.trim(),
        part: $('#ipart', d).value.trim(),
        criteria: $('#icri', d).value.trim(),
        expected: $('#iexp', d).value.trim(),
        kind: $('input[name="kind"]:checked', d).value,
      };
      try {
        if (isNew) {
          const same = S.items.filter((x) => x.section === section);
          row.sort_order = same.length
            ? Math.max(...same.map((x) => x.sort_order)) + 1
            : (S.items.length ? Math.max(...S.items.map((x) => x.sort_order)) : 0) + 100;
          await api.createItem(row);
        } else {
          if (section !== item.section) {
            const same = S.items.filter((x) => x.section === section);
            row.sort_order = same.length
              ? Math.max(...same.map((x) => x.sort_order)) + 1
              : Math.max(...S.items.map((x) => x.sort_order)) + 100;
          }
          await api.updateItem(item.id, row);
        }
        // 같은 구분의 설명은 항상 한 가지로 맞춤
        if (row.section_hint) {
          const sibling = S.items.filter((x) => x.section === section && x.id !== item?.id && x.section_hint !== row.section_hint);
          await Promise.all(sibling.map((x) => api.updateItem(x.id, { section_hint: row.section_hint })));
        }
        closeSheet();
        await loadItems();
        await loadVehicles();
        renderItemsList();
        toast(isNew ? '항목을 추가했어요.' : '저장했어요.');
      } catch (err) {
        btn.disabled = false;
        toast(err.network ? '오프라인에서는 항목을 바꿀 수 없어요.' : err.message, { ms: 4000 });
      }
    });
    if (!isNew) {
      $('#iDel', d).addEventListener('click', async () => {
        const yes = await confirmSheet({
          title: '항목을 삭제할까요?',
          body: '모든 차량의 시트에서 이 항목이 사라져요.\n(기존 점검 기록은 서버에 보관돼요)',
          ok: '삭제', danger: true,
        });
        if (!yes) return;
        try {
          await api.updateItem(item.id, { active: false });
          await loadItems();
          await loadVehicles();
          renderItemsList();
          toast('삭제했어요.');
        } catch (err) { toast(err.network ? '오프라인에서는 삭제할 수 없어요.' : err.message); }
      });
    }
  });
}

async function moveItem(iid, dir) {
  const secName = S.items.find((x) => x.id === iid)?.section;
  const list = S.items.filter((x) => x.section === secName);
  const i = list.findIndex((x) => x.id === iid);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= list.length) return;
  const a = list[i]; const b = list[j];
  try {
    await Promise.all([
      api.updateItem(a.id, { sort_order: b.sort_order }),
      api.updateItem(b.id, { sort_order: a.sort_order }),
    ]);
    await loadItems();
    renderItemsList();
  } catch (err) { toast(err.network ? '오프라인에서는 순서를 바꿀 수 없어요.' : err.message); }
}

/* ───────────────────────── CSV 내보내기 ───────────────────────── */
const csvCell = (v) => {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

async function exportCsv() {
  toast('내보낼 데이터를 모으는 중…', { ms: 1500 });
  let results;
  try { results = await api.listAllResults(); } catch (err) {
    toast(err.network ? '오프라인에서는 내보낼 수 없어요.' : err.message);
    return;
  }
  await loadVehicles();
  const byVehicle = new Map();
  for (const r of results) {
    if (!byVehicle.has(r.vehicle_id)) byVehicle.set(r.vehicle_id, new Map());
    byVehicle.get(r.vehicle_id).set(r.item_id, r);
  }
  const vehicles = [...S.vehicles].sort((a, b) => a.created_at.localeCompare(b.created_at));
  const label = { ok: 'OK', ng: 'NG', na: 'N/A' };
  // 종이 시트와 같은 배치: 위쪽에 Body No./지역/점검일, 아래에 항목 행, 오른쪽으로 차량 열
  const head = ['구분', '소제목', '부품구분', '기준', '시동 OFF/ON 후 상태'];
  const lines = [
    ['', '', '', '', 'Body No.', ...vehicles.map((v) => v.body_no)],
    ['', '', '', '', '지역', ...vehicles.map((v) => v.region)],
    ['', '', '', '', '점검일', ...vehicles.map((v) => v.inspected_on)],
    [...head, ...vehicles.map((_, i) => String(i + 1))],
  ];
  for (const it of S.items) {
    lines.push([
      it.section, it.group_label, it.part, it.criteria, it.expected,
      ...vehicles.map((v) => {
        const r = byVehicle.get(v.id)?.get(it.id);
        if (!r || (!r.status && !r.value_text && !r.note)) return '';
        return [r.status ? label[r.status] : '', r.value_text, r.note && `메모: ${r.note}`].filter(Boolean).join(' / ');
      }),
    ]);
  }
  const csv = `\ufeff${lines.map((l) => l.map(csvCell).join(',')).join('\r\n')}`;
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url; a.download = `점검시트_${todayStr().replace(/-/g, '')}.csv`;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  toast('CSV 파일을 저장했어요.');
}

/* ───────────────────────── 이벤트 ───────────────────────── */
app.addEventListener('click', async (e) => {
  const t = e.target.closest('[data-action]');
  if (!t) return;
  const act = t.dataset.action;
  const card = t.closest('.card');
  const iid = card?.dataset.item;

  switch (act) {
    case 'add-vehicle': openAddVehicle(); break;
    case 'export': exportCsv(); break;
    case 'retry': refreshCurrent(); break;
    case 'filter':
      S.filter = t.dataset.filter;
      $$('.chip').forEach((c) => c.setAttribute('aria-pressed', String(c.dataset.filter === S.filter)));
      renderVehicleList();
      break;
    case 'back': location.hash = '#/'; break;
    case 'switch': openSwitcher(); break;
    case 'vmenu': openVehicleMenu(); break;
    case 'goto': document.getElementById(`sec-${t.dataset.sec}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); break;
    case 'set': setStatus(iid, t.dataset.status); break;
    case 'same': {
      const it = S.items.find((x) => x.id === iid);
      setCell(S.vid, iid, { value_text: it.criteria, status: 'ok' });
      queueCell(S.vid, iid); patchCard(iid); patchProgress();
      navigator.vibrate?.(8);
      break;
    }
    case 'note': {
      card.classList.toggle('note-open');
      if (card.classList.contains('note-open')) $('textarea', card).focus();
      break;
    }
    case 'sec-ok': {
      const sec = sectionsOf(S.items)[Number(t.dataset.sec)];
      const changed = sec.items.filter((it) => !getCell(S.vid, it.id).status);
      if (!changed.length) { toast('이미 모든 칸이 채워져 있어요.'); break; }
      changed.forEach((it) => { setCell(S.vid, it.id, { status: 'ok' }); queueCell(S.vid, it.id); patchCard(it.id); });
      patchProgress();
      toast(`${changed.length}개 항목을 정상으로 표시했어요.`, {
        action: '되돌리기',
        onAction: () => {
          changed.forEach((it) => { setCell(S.vid, it.id, { status: null }); queueCell(S.vid, it.id); patchCard(it.id); });
          patchProgress();
        },
        ms: 5000,
      });
      break;
    }
    case 'add-item': openItemForm(null, t.dataset.section); break;
    case 'edit-item': openItemForm(S.items.find((x) => x.id === t.closest('.irow').dataset.item)); break;
    case 'move-up': moveItem(t.closest('.irow').dataset.item, -1); break;
    case 'move-down': moveItem(t.closest('.irow').dataset.item, 1); break;
    default: break;
  }
});

app.addEventListener('input', (e) => {
  const t = e.target;
  if (t.id === 'q') { S.q = t.value; renderVehicleList(); return; }
  const field = t.dataset.field;
  if (!field) return;
  const card = t.closest('.card');
  const iid = card.dataset.item;
  setCell(S.vid, iid, { [field]: t.value });
  queueCell(S.vid, iid);
  if (field === 'note') $('.memo-btn', card).classList.toggle('has', !!t.value);
});

function openVehicleMenu() {
  const v = currentVehicle();
  if (!v) return;
  openSheet(`
    <h2>${esc(v.body_no)}</h2>
    <div class="menu-list">
      <button class="menu-item" data-m="edit">${icon('edit')}차량 정보 수정 (번호 · 지역 · 점검일 · 메모)</button>
      <button class="menu-item" data-m="hide">${icon('check')}${S.hideDone ? '모든 항목 보기' : '남은 항목만 보기'}</button>
      <button class="menu-item" data-m="export">${icon('download')}CSV로 내보내기</button>
      <button class="menu-item danger" data-m="delete">${icon('trash')}이 차량 삭제</button>
    </div>`, (d) => {
    $('.menu-list', d).addEventListener('click', async (e) => {
      const b = e.target.closest('[data-m]');
      if (!b) return;
      const m = b.dataset.m;
      closeSheet();
      if (m === 'edit') setTimeout(() => openEditVehicle(v), 60);
      if (m === 'export') exportCsv();
      if (m === 'hide') { S.hideDone = !S.hideDone; applyHideDone(); toast(S.hideDone ? '점검한 항목을 숨겼어요.' : '모든 항목을 표시해요.'); }
      if (m === 'delete') {
        setTimeout(async () => {
          const yes = await confirmSheet({
            title: `${v.body_no} 삭제`,
            body: '이 차량과 점검 기록이 서버에서 영구 삭제돼요.',
            ok: '삭제', danger: true,
          });
          if (!yes) return;
          try {
            await api.deleteVehicle(v.id);
            Object.keys(outbox).forEach((k) => { if (k.startsWith(`${v.id}:`)) delete outbox[k]; });
            LS.set(OUTBOX_KEY, outbox);
            LS.del(`sheet-res-${v.id}`);
            S.vehicles = S.vehicles.filter((x) => x.id !== v.id);
            LS.set('sheet-vehicles', S.vehicles);
            toast('삭제했어요.');
            location.hash = '#/';
          } catch (err) { toast(err.network ? '오프라인에서는 삭제할 수 없어요.' : err.message); }
        }, 60);
      }
    });
  });
}

window.addEventListener('scroll', () => {
  if (location.hash === '' || location.hash === '#/') homeScroll = window.scrollY;
}, { passive: true });

/* ───────────────────────── 시작 ───────────────────────── */
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
route();
if (pendingCount()) scheduleFlush(800);
