/* SWG Tracker Desktop — shared helpers.
   All web/js files are classic scripts loaded in order (see index.html), so
   top-level consts here are visible to every page controller. */

// Every bridge call flows through a recording proxy so the network log
// (Settings → Troubleshooting) sees the legacy per-method endpoints too —
// get_sales, get_schematic, … — not just apiFetch's generic gateway.
const NETLOG_SKIP = new Set(['log_js']); // log spam, and never worth debugging
// bridge calls that change server data (or the mail ledger) — they void the reuse windows below
const BRIDGE_WRITE = /^(add_|update_|remove_|delete_|create_|assign_|rename_|accept_|promote_|toggle_|save_|mark_|mail_rename|mail_archive|start_monitoring|stop_monitoring)/;
let _netProxy = null;
let _netProxyFor = null;
const api = () => {
  const raw = window.pywebview.api;
  if (!raw) return raw;
  if (_netProxy && _netProxyFor === raw) return _netProxy;
  _netProxyFor = raw;
  _netProxy = new Proxy(raw, {
    get(t, prop) {
      const v = t[prop];
      if (typeof v !== 'function') return v;
      if (NETLOG_SKIP.has(prop)) return v.bind(t);
      return (...args) => {
        if (BRIDGE_WRITE.test(prop)) visitVoidAll(); // a server write — reused reads are stale now
        const t0 = performance.now();
        const isGw = prop === 'api_request'; // generic gateway carries its own method/endpoint
        const method = isGw ? String(args[0] || 'CALL') : 'CALL';
        const label = isGw ? String(args[1] || prop) : String(prop);
        const opts = isGw ? { data: args[2], params: args[3] } : { data: args.length ? args : null };
        const p = v.apply(t, args);
        if (p && typeof p.then === 'function') {
          p.then(
            (res) => netRecord(method, label, opts, res, performance.now() - t0),
            (err) => netRecord(method, label, opts, { ok: false, error: String(err) }, performance.now() - t0),
          );
        }
        return p;
      };
    },
  });
  return _netProxy;
};

// Generic gateway to the swgtracker.com API. Prefer this for NEW endpoints so they
// ride the auto-updating UI bundle and don't need a client/shell download. Falls back
// cleanly if the running shell predates the gateway (older .app + freshly-pulled UI).
//   apiFetch('POST', 'api/foo.php', { data: {...} })
//   apiFetch('GET',  'api/foo.php', { params: {...} })
function apiFetch(method, endpoint, opts = {}) {
  const bridge = api();
  if (!bridge || typeof bridge.api_request !== 'function') {
    return Promise.resolve({ ok: false, error: 'This needs a newer app version — please update the desktop client.' });
  }
  if (String(method).toUpperCase() !== 'GET') visitVoidAll(); // a write — reused reads are stale now
  // recording happens in the api() proxy — no double-log here
  return bridge.api_request(method, endpoint, opts.data ?? null, opts.params ?? null)
    .then((res) => {
      if (res && !res.ok && typeof gateOnUnsupported === 'function') gateOnUnsupported(res.error);
      // any answer from the site means we're online — drop the banner without waiting for the next pulse
      if (res && res.ok && typeof setOffline === 'function' && document.body.classList.contains('offline')) setOffline(false);
      return res;
    });
}

// ---- shared reads + per-visit freshness (perf 2026-12-14) -------------------
// Boot fired the same GET from several pages at once (prefs.php ×3, the review
// queue ×2, …); apiGetShared() hands every caller the one in-flight answer, and
// with maxAge > 0 reuses an answer that's at most that old. Pages that re-read on
// every visit ask visitFresh() first. ANY write the app makes (a POST/PUT/DELETE
// through apiFetch, or a bridge add_/update_/delete_… call — see api() above)
// voids every reuse window, so whatever the user just did still shows on the next
// read exactly as before. Refresh buttons don't ask — they always reload.
// Callers share one response object: read it, don't mutate it.
const _apiShare = new Map(); // key -> { p, pending, at, epoch }
let _visitEpoch = 0;
const _visitAt = {};
function visitVoidAll() {
  _visitEpoch++;
  for (const [k, e] of _apiShare) if (!e.pending) _apiShare.delete(k);
}
function visitForget(key) { delete _visitAt[key]; }
function visitMark(key) { _visitAt[key] = { at: Date.now(), epoch: _visitEpoch }; }
function visitFresh(key, ms) {
  const f = _visitAt[key];
  return !!f && f.epoch === _visitEpoch && Date.now() - f.at < ms;
}
function _apiShareKey(endpoint, params) { return endpoint + (params ? '?' + JSON.stringify(params) : ''); }
function apiGetShared(endpoint, params = null, maxAge = 0) {
  const key = _apiShareKey(endpoint, params);
  const hit = _apiShare.get(key);
  if (hit && (hit.pending || (hit.epoch === _visitEpoch && Date.now() - hit.at < maxAge))) return hit.p;
  const ent = { pending: true, at: 0, epoch: _visitEpoch, p: null };
  ent.p = apiFetch('GET', endpoint, params ? { params } : {}).then((res) => {
    ent.pending = false;
    if (res && res.ok) ent.at = Date.now(); else if (_apiShare.get(key) === ent) _apiShare.delete(key);
    return res;
  }, (e) => { ent.pending = false; if (_apiShare.get(key) === ent) _apiShare.delete(key); throw e; });
  _apiShare.set(key, ent);
  return ent.p;
}
// a recent answer (or the one in flight) if there is one — never fetches
function apiSharePeek(endpoint, params = null, maxAge = 0) {
  const hit = _apiShare.get(_apiShareKey(endpoint, params));
  return hit && (hit.pending || (hit.epoch === _visitEpoch && Date.now() - hit.at < maxAge)) ? hit.p : null;
}

// api/categories.php (≈440 KB: resource tree, types, schematic categories) was
// fetched by up to eight pages, four of them at boot. It changes about never
// within a session — one fetch, shared; getCategories(true) forces a fresh copy.
let _catsP = null;
function getCategories(force = false) {
  if (_catsP && !force) return _catsP;
  const b = api();
  const p = (b && typeof b.get_categories === 'function' ? b.get_categories() : apiFetch('GET', 'api/categories.php'))
    .then((res) => { if (!(res && res.ok) && _catsP === p) _catsP = null; return res; },
      (e) => { if (_catsP === p) _catsP = null; throw e; });
  _catsP = p;
  return p;
}

// ---- background sweeps (perf 2026-12-14) -------------------------------------
// One shared clock for the periodic "anything due?" checks that used to keep a
// setInterval each. A job says how often it runs (every), when it first runs
// (first), whether it keeps running while the window is hidden (hidden: true —
// only the ones whose desktop notice matters mid-game, like restock alerts) and
// whether its feature is in use at all (inUse — no inventory, switched-off alerts,
// … = no server call). Due jobs run one per tick, so they never land in a burst;
// one skipped while hidden runs shortly after the window comes back.
//   bgSweep('inventory', invNotifySweep, { every: 10 * 60e3, first: 20e3, hidden: true, inUse: () => … })
const BG_TICK_MS = 20 * 1000;
const bgJobs = [];
let bgTimer = null;
function bgSweep(name, fn, o = {}) {
  bgJobs.push({ name, fn, every: o.every, hidden: !!o.hidden, inUse: o.inUse || null,
    due: Date.now() + (o.first ?? o.every), running: false });
  if (bgTimer) return;
  bgTimer = setInterval(bgTick, BG_TICK_MS);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) setTimeout(bgTick, 2000); });
}
function bgTick() {
  const now = Date.now();
  const due = bgJobs.filter((j) => !j.running && j.due <= now && (j.hidden || !document.hidden))
    .sort((a, b) => a.due - b.due);
  for (const j of due) {
    j.due = now + j.every;
    let use = true;
    try { use = !j.inUse || j.inUse(); } catch (_) { /* unknown = run */ }
    if (!use) continue;           // costs nothing — look at the next one
    j.running = true;
    Promise.resolve().then(j.fn).catch(() => {}).finally(() => { j.running = false; });
    return;                       // one server call per tick
  }
}

// ---- network debug log (Settings → Troubleshooting → Open network log) ----
// Every apiFetch is recorded into a ring buffer; the floating window shows
// them live so a user can reproduce an issue and copy the failing entry
// (request + response) straight into a bug report.
const netLog = { entries: [], max: 150, seq: 0, paused: false };
function netTrunc(v, cap) {
  if (v === null || v === undefined) return '';
  let s;
  try { s = typeof v === 'string' ? v : JSON.stringify(v, null, 1); } catch (_) { s = String(v); }
  return s.length > cap ? `${s.slice(0, cap)}\n… (${s.length - cap} more chars truncated)` : s;
}
function netRecord(method, endpoint, opts, res, ms) {
  if (netLog.paused) return;
  netLog.entries.unshift({
    id: ++netLog.seq,
    at: new Date(),
    method,
    endpoint,
    params: netTrunc(opts.params, 2000),
    body: netTrunc(opts.data, 4000),
    ok: !!(res && res.ok),
    error: (res && res.error) || '',
    ms: Math.round(ms),
    res: netTrunc(res && (res.data !== undefined ? res.data : res), 12000),
  });
  if (netLog.entries.length > netLog.max) netLog.entries.length = netLog.max;
  if (document.getElementById('netlog-win')) netRenderRows();
}
function netRowHtml(e) {
  return `<div class="netlog-row ${e.ok ? '' : 'netlog-err'}" data-netrow="${e.id}">
      <span class="netlog-status">${e.ok ? '<i class="fa-solid fa-circle-check"></i>' : '<i class="fa-solid fa-circle-xmark"></i>'}</span>
      <span class="netlog-method">${escapeHtml(e.method)}</span>
      <span class="netlog-ep">${escapeHtml(e.endpoint)}</span>
      <span class="netlog-ms">${e.ms}ms</span>
      <span class="netlog-time">${e.at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' })}</span>
    </div>
    <div class="netlog-detail" data-netdetail="${e.id}" hidden>
      ${e.error ? `<div class="netlog-block netlog-errline">${escapeHtml(e.error)}</div>` : ''}
      ${e.params ? `<div class="netlog-label">query params</div><pre class="netlog-block">${escapeHtml(e.params)}</pre>` : ''}
      ${e.body ? `<div class="netlog-label">request body</div><pre class="netlog-block">${escapeHtml(e.body)}</pre>` : ''}
      <div class="netlog-label">response</div><pre class="netlog-block">${escapeHtml(e.res || '(empty)')}</pre>
      <button class="btn btn-sm btn-outline-secondary" data-netcopy="${e.id}"><i class="fa-solid fa-copy"></i> Copy entry for a bug report</button>
    </div>`;
}
function netRenderRows() {
  const body = document.querySelector('#netlog-win .netlog-body');
  if (!body) return;
  const openIds = new Set([...body.querySelectorAll('[data-netdetail]:not([hidden])')].map((d) => d.dataset.netdetail));
  body.innerHTML = netLog.entries.length
    ? netLog.entries.map(netRowHtml).join('')
    : '<div class="empty-state is-compact">No requests yet — use the app and they appear here newest-first.</div>';
  openIds.forEach((id) => { const d = body.querySelector(`[data-netdetail="${id}"]`); if (d) d.hidden = false; });
}
function netOpenWindow() {
  let win = document.getElementById('netlog-win');
  if (win) { win.remove(); return; }
  win = document.createElement('div');
  win.id = 'netlog-win';
  win.className = 'sb-shotwin netlog-win'; // reuse the draggable/resizable window chrome
  win.innerHTML = `
    <div class="sb-shotwin-bar"><i class="fa-solid fa-network-wired"></i> Network log
      <span class="sb-shotwin-hint">every request the app makes · click a row for details</span>
      <button class="btn btn-icon" data-netpause title="Pause/resume capturing"><i class="fa-solid fa-pause"></i></button>
      <button class="btn btn-icon" data-netclear title="Clear the log"><i class="fa-solid fa-eraser"></i></button>
      <button class="btn btn-icon" data-netclose title="Close"><i class="fa-solid fa-xmark"></i></button></div>
    <div class="sb-shotwin-body netlog-body"></div>`;
  win.style.right = '24px';
  win.style.top = '64px';
  win.style.width = 'min(46vw, 680px)';
  win.style.height = '70vh';
  win.addEventListener('click', async (e) => {
    if (e.target.closest('[data-netclose]')) { win.remove(); return; }
    if (e.target.closest('[data-netclear]')) { netLog.entries = []; netRenderRows(); return; }
    const pause = e.target.closest('[data-netpause]');
    if (pause) {
      netLog.paused = !netLog.paused;
      pause.innerHTML = netLog.paused ? '<i class="fa-solid fa-play"></i>' : '<i class="fa-solid fa-pause"></i>';
      pause.classList.toggle('netlog-paused', netLog.paused);
      return;
    }
    const copy = e.target.closest('[data-netcopy]');
    if (copy) {
      const entry = netLog.entries.find((x) => String(x.id) === copy.dataset.netcopy);
      if (entry) {
        const text = `${entry.method} ${entry.endpoint} — ${entry.ok ? 'ok' : `FAILED: ${entry.error}`} (${entry.ms}ms, ${entry.at.toLocaleString()})\n`
          + (entry.params ? `params: ${entry.params}\n` : '')
          + (entry.body ? `body: ${entry.body}\n` : '')
          + `response: ${entry.res}`;
        try { await navigator.clipboard.writeText(text); toast('Copied — paste it into your bug report'); }
        catch (_) { toast('Copy failed — select the text manually', false); }
      }
      return;
    }
    const row = e.target.closest('[data-netrow]');
    if (row) {
      const d = win.querySelector(`[data-netdetail="${row.dataset.netrow}"]`);
      if (d) d.hidden = !d.hidden;
    }
  });
  // drag by the title bar (same behaviour as the screenshot windows)
  const bar = win.querySelector('.sb-shotwin-bar');
  bar.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.btn')) return;
    const r = win.getBoundingClientRect();
    win.style.left = `${r.left}px`; win.style.top = `${r.top}px`; win.style.right = 'auto';
    const dx = e.clientX - r.left, dy = e.clientY - r.top;
    const move = (ev) => {
      win.style.left = `${Math.max(0, Math.min(window.innerWidth - 80, ev.clientX - dx))}px`;
      win.style.top = `${Math.max(0, Math.min(window.innerHeight - 40, ev.clientY - dy))}px`;
    };
    const up = () => { document.removeEventListener('pointermove', move); document.removeEventListener('pointerup', up); };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
    e.preventDefault();
  });
  document.body.appendChild(win);
  netRenderRows();
}

// Forward JS errors to the Python log — the webview has no visible console.
window.addEventListener('error', (e) => {
  try { window.pywebview?.api?.log_js('error', `${e.message} @ ${e.filename}:${e.lineno}`); } catch (_) { /* ignore */ }
});
window.addEventListener('unhandledrejection', (e) => {
  const r = e.reason;
  // WebKit stacks don't include the message line (V8's do) — log both
  try { window.pywebview?.api?.log_js('error', `unhandled rejection: ${(r && r.message) || ''} :: ${(r && r.stack) || r}`); } catch (_) { /* ignore */ }
});
// Draggable cards/rows (factories, harvesters, inventory, …) vs text
// selection: a mouse-drag inside an input tried to MOVE the card instead of
// selecting text (Danvar/Eponine). Pressing inside any editable field
// disarms the ancestor's draggable until the mouse releases.
document.addEventListener('mousedown', (e) => {
  if (!e.target.closest('input, textarea, select, [contenteditable="true"]')) return;
  const drag = e.target.closest('[draggable="true"]');
  if (!drag) return;
  drag.setAttribute('draggable', 'false');
  const restore = () => {
    drag.setAttribute('draggable', 'true');
    document.removeEventListener('mouseup', restore);
  };
  document.addEventListener('mouseup', restore);
}, true);

const $ = (sel) => document.querySelector(sel);
const safeInt = (v) => { const n = parseInt(v, 10); return Number.isFinite(n) ? n : 0; };

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ---- community notes on resources & schematics (api/comments.php) ---------
// One component, two mounts (#rd-comments / #scd-comments): field reports,
// tips, and photos, attributed and self-deletable. Photos ride the same
// shrink-to-JPEG + data-URL path the proof screenshots use, and open in the
// floating compare windows.
// opts (all optional): { head, sub, placeholder, maxW (downscale photos to this
// longest side, default the proof-shot 1600), onRows(rows) after every load,
// onImage(url) to open a thumbnail somewhere other than the floating window }.
// Up to CMT_MAX_IMAGES screenshots per note, picked, pasted or dropped on the section.
const CMT_MAX_IMAGES = 4; // api/comments.php (includes/comments.inc.php COMMENT_MAX_IMAGES)
function cmtMount(hostSel, kind, id, opts = {}) {
  const host = document.querySelector(hostSel);
  if (!host) return;
  host.dataset.kind = kind;
  host.dataset.id = String(id);
  host._opts = opts || {};
  if (!host.dataset.wired) {
    host.dataset.wired = '1';
    const o = host._opts;
    host._imgs = [];
    host.innerHTML = `
      <div class="cmt-head">${escapeHtml(o.head || 'Community notes')} <span class="settings-sub">${escapeHtml(o.sub || 'field reports, tips, screenshots — visible to every app user')}</span></div>
      <div class="cmt-compose">
        <textarea class="cmt-input" rows="2" maxlength="1000" placeholder="${escapeHtml(o.placeholder || 'Leave a note for fellow crafters…')}" aria-label="Your note"></textarea>
        <div class="cmt-attached" hidden></div>
        <div class="cmt-actions">
          <input type="file" class="cmt-file" accept="image/png,image/jpeg,image/webp" multiple hidden>
          <button type="button" class="cmt-tool cmt-attach" title="Attach screenshots (up to ${CMT_MAX_IMAGES})" aria-label="Attach screenshots"><i class="fa-solid fa-image"></i></button>
          <span class="cmt-hint">Paste or drop screenshots</span>
          <button type="button" class="btn btn-sm btn-accent cmt-post"><i class="fa-solid fa-paper-plane"></i> Post</button>
        </div>
      </div>
      <div class="cmt-list"><span class="stat_off">Loading notes…</span></div>`;
    // the composer grows with the note instead of scrolling inside itself
    const ta = host.querySelector('.cmt-input');
    ta.addEventListener('input', () => {
      ta.style.height = 'auto';
      ta.style.height = `${Math.min(300, ta.scrollHeight + 2)}px`;
    });
    const box = host.querySelector('.cmt-compose');
    const chips = host.querySelector('.cmt-attached');
    const drawChips = () => {
      chips.hidden = !host._imgs.length;
      chips.innerHTML = host._imgs.map((u, i) => `<span class="cmt-chip"><img src="${u}" alt=""><button type="button" class="cmt-unattach" data-i="${i}" title="Remove this screenshot" aria-label="Remove this screenshot"><i class="fa-solid fa-xmark"></i></button></span>`).join('')
        + (host._imgs.length ? `<span class="cmt-chipnote">${host._imgs.length}/${CMT_MAX_IMAGES}</span>` : '');
    };
    host._drawChips = drawChips;
    const fileInp = host.querySelector('.cmt-file');
    host.querySelector('.cmt-attach').addEventListener('click', () => fileInp.click());
    const attach = async (files) => {
      for (const f of files) {
        if (!f) continue;
        if (host._imgs.length >= CMT_MAX_IMAGES) { toast(`Up to ${CMT_MAX_IMAGES} screenshots per note`, false); break; }
        if (!/^image\/(png|jpeg|webp|gif|bmp)$/i.test(f.type || '')) { toast('That isn’t an image', false); continue; }
        try {
          const d = host._opts.maxW ? await cmtShrinkImage(f, host._opts.maxW)
            : typeof sbShrinkImage === 'function' ? await sbShrinkImage(f) : null;
          if (d) host._imgs.push(d);
        } catch (_) { toast('Could not read that image', false); }
      }
      drawChips();
    };
    fileInp.addEventListener('change', () => {
      const files = [...(fileInp.files || [])];
      fileInp.value = '';
      attach(files);
    });
    // paste screenshots straight into the note, or drop them on the section
    ta.addEventListener('paste', (e) => {
      const files = [...((e.clipboardData && e.clipboardData.items) || [])]
        .filter((x) => x.kind === 'file' && /^image\//.test(x.type)).map((x) => x.getAsFile());
      if (!files.length) return;
      e.preventDefault();
      attach(files);
    });
    ta.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); host.querySelector('.cmt-post').click(); }
    });
    box.addEventListener('click', (e) => { if (e.target === box) ta.focus(); });
    host.addEventListener('dragover', (e) => {
      if (![...(e.dataTransfer?.types || [])].includes('Files')) return;
      e.preventDefault(); box.classList.add('is-dropping');
    });
    host.addEventListener('dragleave', (e) => { if (!host.contains(e.relatedTarget)) box.classList.remove('is-dropping'); });
    host.addEventListener('drop', (e) => {
      const files = [...(e.dataTransfer?.files || [])].filter((x) => /^image\//.test(x.type));
      box.classList.remove('is-dropping');
      if (!files.length) return;
      e.preventDefault();
      attach(files);
    });
    host.addEventListener('click', async (e) => {
      const un = e.target.closest('.cmt-unattach');
      if (un) { host._imgs.splice(safeInt(un.dataset.i), 1); drawChips(); return; }
      if (e.target.closest('.cmt-post')) {
        const ta = host.querySelector('.cmt-input');
        const body = ta.value.trim();
        if (body.length < 2) { toast('Write something first', false); return; }
        const btn = host.querySelector('.cmt-post');
        if (btn.disabled) return;
        btn.disabled = true;
        const imgs = host._imgs;
        // `image` too, so a site that predates multi-screenshot notes still keeps the first
        const res = await apiFetch('POST', 'api/comments.php', {
          data: { kind: host.dataset.kind, id: safeInt(host.dataset.id), body,
            images: imgs.length ? imgs : undefined, image: imgs[0] || undefined },
        }).catch((err) => ({ ok: false, error: String(err) }));
        btn.disabled = false;
        if (!res.ok) { toast(res.error || 'Posting failed — site update pending?', false); return; }
        ta.value = '';
        ta.style.height = '';
        host._imgs = [];
        drawChips();
        toast('Posted — thanks for the field report');
        cmtLoad(host);
        return;
      }
      const del = e.target.closest('[data-cmtdel]');
      if (del) {
        if (!confirmArm(del, 'Click again to delete')) return;
        const res = await apiFetch('DELETE', `api/comments.php?id=${safeInt(del.dataset.cmtdel)}`)
          .catch((err) => ({ ok: false, error: String(err) }));
        if (res.ok) { toast('Note removed'); cmtLoad(host); }
        return;
      }
      const img = e.target.closest('[data-cmtimg]');
      if (img) {
        if (typeof host._opts.onImage === 'function') host._opts.onImage(img.dataset.cmtimg);
        else if (typeof sbShowShot === 'function') sbShowShot(img.dataset.cmtimg);
      }
    });
  } else if (host._drawChips) {
    // another entity in the same host: drop what was attached for the last one
    host._imgs = [];
    host._drawChips();
  }
  cmtLoad(host);
}

// a note's screenshots (`images` from a multi-screenshot site, else the single `image`)
const cmtImagesOf = (c) => (Array.isArray(c.images) && c.images.length ? c.images : (c.image ? [c.image] : []));

async function cmtLoad(host) {
  const wantId = host.dataset.id;
  const res = await apiFetch('GET', 'api/comments.php',
    { params: { kind: host.dataset.kind, id: wantId } }).catch((e) => ({ ok: false, error: String(e) }));
  if (host.dataset.id !== wantId) return; // navigated to another entity meanwhile
  const list = host.querySelector('.cmt-list');
  if (!list) return;
  if (!res.ok) {
    list.innerHTML = '<div class="empty-state is-compact">Notes aren\'t available yet — site update pending.</div>';
    if (host._opts && typeof host._opts.onRows === 'function') host._opts.onRows([]);
    return;
  }
  const rows = (res.data && res.data.comments) || [];
  if (host._opts && typeof host._opts.onRows === 'function') host._opts.onRows(rows);
  list.innerHTML = rows.length ? rows.map((c) => {
    const imgs = cmtImagesOf(c);
    return `
    <div class="cmt-item">
      <div class="cmt-meta"><b>${escapeHtml(c.by)}</b> <span class="cmt-when">${fmtAgoTip(c.at)}</span>
        ${c.mine ? `<a role="button" class="cmt-del" data-cmtdel="${c.id}" title="Delete your note"><i class="fa-solid fa-trash-can"></i></a>` : ''}</div>
      <div class="cmt-body">${escapeHtml(c.body)}</div>
      ${imgs.length ? `<div class="cmt-shots">${imgs.map((u) => `<button type="button" class="cmt-shot" data-cmtimg="${escapeHtml(u)}" title="Open full size"><img src="https://swgtracker.com${escapeHtml(u)}" loading="lazy" alt="Screenshot attached to this note"></button>`).join('')}</div>` : ''}
    </div>`;
  }).join('')
    : '<div class="empty-state is-compact">No notes yet — <b>Post</b> the first field report.</div>';
}

// downscale a photo so its longest side is ≤ maxW, as a JPEG data URL (game
// screenshots are huge; comments.php caps uploads at 8MB)
function cmtShrinkImage(file, maxW = 1920) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxW / Math.max(img.width, img.height));
      const cv = document.createElement('canvas');
      cv.width = Math.max(1, Math.round(img.width * scale));
      cv.height = Math.max(1, Math.round(img.height * scale));
      cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
      URL.revokeObjectURL(img.src);
      let q = 0.85; let out = cv.toDataURL('image/jpeg', q);
      while (out.length > 7.5 * 1024 * 1024 * 4 / 3 && q > 0.4) { q -= 0.15; out = cv.toDataURL('image/jpeg', q); }
      resolve(out);
    };
    img.onerror = () => reject(new Error('unreadable image'));
    img.src = URL.createObjectURL(file);
  });
}

// ---- account-level preferences (api/prefs.php, synced server-side so the
// email crons honor them too) ----------------------------------------------
const appPrefs = { ignore_mustafar: 0, power_tools: 0, name: '', _loaded: false }; // name = site username (greeting)

async function loadPrefs(force = false) {
  if (appPrefs._loaded && !force) return appPrefs;
  try {
    // shared: boot asks from Home, My Schematics and the pins sync at once
    const r = await apiGetShared('api/prefs.php', null, force ? 0 : 5000);
    if (r.ok && r.data && r.data.prefs) { Object.assign(appPrefs, r.data.prefs); appPrefs._loaded = true; }
  } catch (_) { /* older site deploy — defaults apply */ }
  applyPowerTools();
  return appPrefs;
}

// ---- pins follow the account ------------------------------------------------
// The account keeps the pin lists (api/prefs.php ui.pinned_resources /
// ui.pinned_schematics — the website's keys); the local config is this install's
// copy, so pins still show before sign-in and offline. The first sync on an
// install merges its local pins in; after that the account's list wins, so an
// unpin on the website sticks here too.
const PIN_UI = { res: 'pinned_resources', sch: 'pinned_schematics' };
let pinsSyncAt = 0;
// perf 2026-12-14: a focus re-sync was allowed every 60 s — alt-tabbing players hit
// prefs.php constantly. Now at most every 10 min (a pin changed on the website
// can take up to 10 min to show here instead of 1); pins set in the app are instant.
const PINS_SYNC_MS = 10 * 60 * 1000;
function pinsPush(kind, list) {
  apiFetch('PUT', 'api/prefs.php', { data: { ui: { [PIN_UI[kind]]: (list || []).map(String) } } }).catch(() => { /* next sync retries */ });
}
async function pinsSync(force = false) {
  if (!force && Date.now() - pinsSyncAt < PINS_SYNC_MS) return;
  pinsSyncAt = Date.now();
  let ui;
  try {
    const r = await apiGetShared('api/prefs.php', null, 5000);
    if (!r.ok || !r.data) return;
    ui = r.data.ui || {};
  } catch (_) { return; }
  const same = (a, b) => a.length === b.length && a.every((x) => b.includes(x));
  for (const kind of ['res', 'sch']) {
    const key = PIN_UI[kind];
    let local = [];
    try { const l = await (kind === 'res' ? api().get_pinned_resources() : api().get_pinned_schematics()); if (l.ok) local = (l.data || []).map(String); } catch (_) { continue; }
    const acct = Array.isArray(ui[key]) ? ui[key].map(String) : null;
    let first = true;
    try { first = localStorage.getItem('pins_synced_' + kind) !== '1'; } catch (_) { /* ignore */ }
    const want = !acct ? local : first ? [...new Set([...acct, ...local])] : acct;
    if (!same(want, local)) { try { await api().set_config(key, want); } catch (_) { continue; } }
    if (!acct || !same(want, acct)) { if (acct || want.length) pinsPush(kind, want); }
    try { localStorage.setItem('pins_synced_' + kind, '1'); } catch (_) { /* ignore */ }
    const state = kind === 'res' ? (typeof resState !== 'undefined' && resState) : (typeof schState !== 'undefined' && schState);
    if (!state || same(want, [...state.pinned].map(String))) continue;
    state.pinned = new Set(want);
    if (typeof loadedPages === 'undefined') continue;
    if (kind === 'res' && loadedPages.has('resources') && typeof loadResources === 'function') loadResources();
    if (kind === 'sch' && loadedPages.has('schematics') && typeof loadSchematics === 'function') loadSchematics();
  }
}

// ---- Advanced tools (users.power_tools via api/prefs.php) -------------------
// Power-user depth (production runs, stack history, box checks …) stays off
// unless the user turns on Settings → Advanced tools. Off = every page as before.
// powerTools() is the check; body.power-tools shows anything marked .power-only.
// The last known value is remembered so the class is right before prefs load.
function powerTools() { return !!Number(appPrefs.power_tools); }
function applyPowerTools() {
  try { localStorage.setItem('powerTools', powerTools() ? '1' : '0'); } catch (_) { /* ignore */ }
  if (document.body) document.body.classList.toggle('power-tools', powerTools());
}
try { if (localStorage.getItem('powerTools') === '1') appPrefs.power_tools = 1; } catch (_) { /* ignore */ }
if (document.body) document.body.classList.toggle('power-tools', powerTools());

// Mustafarian resource classes are named "Mustafarian …" throughout the tree.
// candidateType = the candidate's class; requiredType = what the slot/rule asks
// for — when THAT is itself Mustafarian, the user opted in and nothing hides.
const isMustafarianType = (name) => /^mustafarian/i.test(String(name || '').trim());
const hideMustafarian = (candidateType, requiredType = '') =>
  !!appPrefs.ignore_mustafar && isMustafarianType(candidateType) && !isMustafarianType(requiredType);

// planet_* config key -> site CSS class (front.css uses "yavin", not "yavin4")
const planetClass = (key) => key.replace('planet_', '').replace('yavin4', 'yavin');

const PLANET_FULL = {
  planet_corellia: 'Corellia', planet_dantooine: 'Dantooine', planet_dathomir: 'Dathomir',
  planet_endor: 'Endor', planet_lok: 'Lok', planet_naboo: 'Naboo',
  planet_rori: 'Rori', planet_talus: 'Talus', planet_tatooine: 'Tatooine',
  planet_yavin4: 'Yavin IV', planet_kashyyyk: 'Kashyyyk', planet_mustafar: 'Mustafar',
};

// ---- column layout for a grid: user order + hidden set, persisted per grid ----
// The Resources grid grew its own version first (resCols / initResCols); this is
// the same idea packaged so other grids (Top Spawns) get it in a few lines.
//   const cols = makeColLayout({ key: 'top-colpref', columns: TOP_COLUMNS, locked: ['name'] });
//   cols.visible()  -> [label, field, cls, tip] tuples in order, hidden dropped
//   cols.all()      -> every column in order (for the picker)
//   wireColPicker(cols, { btn, modal, list, reset, close, rerender })
function makeColLayout({ key, columns, locked = [] }) {
  const lockedSet = new Set(locked);
  const st = { order: null, hidden: new Set() };
  const load = () => {
    try {
      const p = JSON.parse(localStorage.getItem(key) || 'null');
      if (p && Array.isArray(p.order)) { st.order = p.order; st.hidden = new Set(Array.isArray(p.hidden) ? p.hidden : []); return; }
    } catch (_) { /* defaults */ }
    st.order = columns.map((c) => c[1]); st.hidden = new Set();
  };
  const save = () => { try { localStorage.setItem(key, JSON.stringify({ order: st.order, hidden: [...st.hidden] })); } catch (_) {} };
  const all = () => {
    if (!st.order) load();
    const byField = new Map(columns.map((c) => [c[1], c]));
    const out = []; const seen = new Set();
    for (const f of st.order) { if (byField.has(f) && !seen.has(f)) { out.push(byField.get(f)); seen.add(f); } }
    for (const c of columns) { if (!seen.has(c[1])) out.push(c); }   // columns added later still appear
    return out;
  };
  return {
    key, columns, lockedSet, state: st, load, save, all,
    visible: () => all().filter((c) => lockedSet.has(c[1]) || !st.hidden.has(c[1])),
    isVisible: (f) => lockedSet.has(f) || !st.hidden.has(f),
    reset: () => { st.order = columns.map((c) => c[1]); st.hidden = new Set(); save(); },
    toggle: (f, on) => { if (on) st.hidden.delete(f); else st.hidden.add(f); save(); },
    move: (field, beforeField) => {
      const order = all().map((c) => c[1]).filter((f) => f !== field);
      const at = order.indexOf(beforeField);
      order.splice(at < 0 ? order.length : at, 0, field);
      st.order = order; save();
    },
  };
}
function wireColPicker(cols, { btn, modal, list, reset, close, rerender }) {
  const render = () => {
    $(list).innerHTML = cols.all().map(([label, field]) => {
      const locked = cols.lockedSet.has(field);
      return `<div class="rescol-row" draggable="true" data-colfield="${escapeHtml(field)}">
        <i class="fa-solid fa-grip-vertical rescol-grip"></i>
        <label class="rescol-label"><input type="checkbox" ${cols.isVisible(field) ? 'checked' : ''} ${locked ? 'disabled' : ''} data-coltoggle="${escapeHtml(field)}"><span>${escapeHtml(label)}</span></label>
        ${locked ? '<span class="rescol-lock">always on</span>' : ''}
      </div>`;
    }).join('');
  };
  $(btn).addEventListener('click', () => { render(); $(modal).hidden = false; });
  $(close).addEventListener('click', () => { $(modal).hidden = true; });
  $(modal).addEventListener('click', (e) => { if (e.target === $(modal)) $(modal).hidden = true; });
  $(reset).addEventListener('click', () => { cols.reset(); render(); rerender(); });
  $(list).addEventListener('change', (e) => {
    const cb = e.target.closest('[data-coltoggle]');
    if (!cb) return;
    cols.toggle(cb.dataset.coltoggle, cb.checked); rerender();
  });
  let dragField = null;
  const el = $(list);
  el.addEventListener('dragstart', (e) => { const row = e.target.closest('[data-colfield]'); if (!row) return; dragField = row.dataset.colfield; e.dataTransfer.effectAllowed = 'move'; row.classList.add('rescol-dragging'); });
  el.addEventListener('dragend', (e) => { const row = e.target.closest('[data-colfield]'); if (row) row.classList.remove('rescol-dragging'); el.querySelectorAll('.rescol-over').forEach((x) => x.classList.remove('rescol-over')); });
  el.addEventListener('dragover', (e) => { const row = e.target.closest('[data-colfield]'); if (!row || !dragField || row.dataset.colfield === dragField) return; e.preventDefault(); el.querySelectorAll('.rescol-over').forEach((x) => x.classList.remove('rescol-over')); row.classList.add('rescol-over'); });
  el.addEventListener('drop', (e) => { const row = e.target.closest('[data-colfield]'); if (!row || !dragField) return; e.preventDefault(); cols.move(dragField, row.dataset.colfield); dragField = null; render(); rerender(); });
}

// ---- planet editing: the website's "+" on the Planets column, in the app ----
// planetsEditHtml = the badges plus a "+" chip; clicking it opens a popover of
// all twelve planets to toggle (api/resources.php PUT {planets}). The caller
// hands over the row object so toggles patch it in place and repaint.
function planetsEditHtml(res) {
  const id = res.id ?? '';
  return `${planetsHtml(res)}<span class="planet planet-add" data-planetedit="${escapeHtml(String(id))}" title="Add or remove the planets this resource spawns on"><i class="fa-solid fa-plus"></i></span>`;
}
const planetPop = { res: null, onChange: null, busy: false };
function planetPopRender() {
  const r = planetPop.res; const pop = $('#planet-pop');
  if (!r || !pop) return;
  pop.innerHTML = `<div class="planet-pop-title">${escapeHtml(r.name || '')} <span class="settings-sub">— click a planet to toggle it</span></div>
    <div class="planet-pop-grid">${PLANET_KEYS.map((key) => {
      const on = String(r[key] ?? '0') === '1';
      return `<span class="planet planet-pop-chip ${planetClass(key)}${on ? '' : ' off'}" data-planetkey="${key}" title="${PLANET_FULL[key]}${on ? ' — spawning here, click to remove' : ' — click to add'}">${PLANET_FULL[key][0]}<span class="planet-pop-name">${escapeHtml(PLANET_FULL[key])}</span></span>`;
    }).join('')}</div>`;
}
function openPlanetPop(anchor, res, onChange) {
  const pop = $('#planet-pop');
  if (!pop || !res) return;
  planetPop.res = res; planetPop.onChange = onChange || null;
  planetPopRender();
  pop.hidden = false;
  const a = anchor.getBoundingClientRect();
  pop.style.left = `${Math.max(8, Math.min(a.left, window.innerWidth - pop.offsetWidth - 8))}px`;
  pop.style.top = a.bottom + pop.offsetHeight + 8 < window.innerHeight ? `${a.bottom + 6}px` : `${a.top - pop.offsetHeight - 6}px`;
}
function closePlanetPop() { const pop = $('#planet-pop'); if (pop) pop.hidden = true; planetPop.res = null; planetPop.onChange = null; }
function initPlanetPop() {
  const pop = $('#planet-pop');
  if (!pop) return;
  pop.addEventListener('click', async (e) => {
    const chip = e.target.closest('[data-planetkey]');
    if (!chip || planetPop.busy || !planetPop.res) return;
    const r = planetPop.res; const key = chip.dataset.planetkey;
    const next = String(r[key] ?? '0') === '1' ? 0 : 1;
    planetPop.busy = true; chip.classList.add('busy');
    let res;
    try { res = await apiFetch('PUT', 'api/resources.php', { data: { id: safeInt(r.id), planets: { [key]: next } } }); }
    catch (err) { res = { ok: false, error: String(err) }; }
    planetPop.busy = false;
    if (!res.ok || !res.data || !res.data.success) {
      toast(res.data?.error || res.error || 'Could not update the planet — site update pending?', false);
      planetPopRender(); return;
    }
    r[key] = String(next);
    planetPopRender();
    if (planetPop.onChange) planetPop.onChange(r);
  });
  document.addEventListener('mousedown', (e) => { if (!pop.hidden && !e.target.closest('#planet-pop, [data-planetedit]')) closePlanetPop(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closePlanetPop(); });
}
// one delegated opener for every grid/card/page: a "+" chip inside any
// container, with the row looked up by id through `rows()`
function wirePlanetEdit(containerSel, rows) {
  const el = $(containerSel);
  if (!el) return;
  el.addEventListener('click', (e) => {
    const plus = e.target.closest('[data-planetedit]');
    if (!plus) return;
    e.stopPropagation();
    const row = (rows() || []).find((x) => String(x.id) === plus.dataset.planetedit);
    if (!row) return;
    // resolve the badge host NOW: the first repaint replaces the "+" chip, so a
    // lookup from it on the second toggle would find nothing (add-then-remove bug)
    const host = plus.closest('.col-planets, .res-card-planets, .rd-planets-list');
    openPlanetPop(plus, row, () => {
      if (host) host.innerHTML = host.classList.contains('rd-planets-list') ? rdPlanetsListHtml(row) : planetsEditHtml(row);
    });
  });
}

// Resource stat fields (shared by the resources + stockpile grids)
const STAT_FIELDS = new Set(['oq', 'cr', 'cd', 'dr', 'hr', 'ma', 'sr', 'ut', 'fl', 'pe', 'rating']);

// The order the in-game examine window lists a resource's stats (Entangle
// Resistance leads on gemstones). Stat ENTRY dialogs follow it so a player can
// read down the game window and type straight through; grids and cards keep
// their OQ-first order. Mirrors the site's ISD_STAT_ORDER.
const GAME_STAT_ORDER = ['er', 'cr', 'cd', 'dr', 'fl', 'hr', 'ma', 'pe', 'oq', 'sr', 'ut'];

// "Condition OQ=50% SR=50%" -> {oq:50, sr:50}. Shared by the schematic page's
// live formula toggles and My Schematics' upgrade analysis.
function parseFormulaWeights(label) {
  const w = {};
  for (const m of String(label || '').matchAll(/([A-Z]{2})=(\d+)%/g)) {
    w[m[1].toLowerCase()] = safeInt(m[2]);
  }
  return Object.keys(w).length ? w : null;
}

// Weighted quality = Σ weight% × (stat / stat_max × 1000), averaged over formulas.
// A stat the resource class can't have (stat_max == 0, e.g. steel has no PE) is
// dropped and the remaining weights renormalize — matching SWG experimentation,
// where a missing attribute is excluded rather than counted as a zero. rec needs
// stat + stat_max fields.
// The GAME's experimentation math, verified against the server's resourceQuality
// (2919/2950 rows exact across 40 schematics; the rest are one server-side
// anomaly where even the game reports >1000):
//  - each stat is relative to the SCHEMATIC SLOT's required class cap (`caps`,
//    from CLASS_CAPS by slot class code — e.g. Beyrllius Copper caps SR at 483,
//    so SR 475 ≈ 983). NOT the resource's own subclass caps (the old bug that
//    inflated low-cap resources), and not raw /1000 unless the slot class caps
//    at 1000 (most parent classes do). caps == null falls back to raw.
//  - a stat the resource doesn't have (value 0, or slot cap 0) is dropped and
//    its weight redistributes across the present stats
//  - the weights are shares of their own sum: "CD=66 OQ=33" is 2/3 + 1/3, so a
//    line that sums to 99 still reaches 100% (Asenious checked it against his
//    crafts — 99.38% and 95.34%, both ÷99; ÷100 had them 1% low)
function weightedQuality(rec, weightsList, caps = null) {
  if (!rec || !weightsList || !weightsList.length) return null;
  const per = weightsList.map((w) => {
    let q = 0, wsum = 0, missing = false;
    for (const [stat, pct] of Object.entries(w)) {
      const v = safeInt(rec[stat]);
      const cap = caps ? safeInt(caps[stat]) : 1000;
      if (v <= 0 || cap <= 0) { missing = true; continue; }
      q += (v / cap) * 1000 * pct;
      wsum += pct;
    }
    if (!wsum) return 0;
    return Math.min(1000, q / wsum);
  });
  return per.reduce((a, b) => a + b, 0) / per.length;
}

// Class pool from the offline mirror, best-first, with the user's stockpile
// ids always included. Prefers the generic mirror bridge (bundle-shaped);
// pre-v0.11.26 shells fall back to the fixed-shape pool (no stockpile merge).
async function classPool(code, stockIds = []) {
  if (typeof api().ds_resources_query === 'function') {
    const main = await api().ds_resources_query({
      category: String(code), status: '', sort: 'value_rating', order: 'DESC',
      limit: 4000, ids: stockIds,
    });
    // Giant classes (Ferrous Metal: every steel/iron ever) overflow the 4000
    // cap, and the Score-sorted cut silently dropped low-Score rows that are
    // STILL VALID PICKS — recycled canonicals (Score ~50, permanently in
    // spawn) vanished from Lab pools (snickerfritz: smelted metals missing).
    // A second, small in-spawn query guarantees every current spawn makes it.
    try {
      const act = await api().ds_resources_query({
        category: String(code), status: '1', sort: 'value_rating', order: 'DESC', limit: 2000,
      });
      if (main && main.ok && Array.isArray(main.data) && act && act.ok && Array.isArray(act.data)) {
        const have = new Set(main.data.map((r) => String(r.id)));
        for (const r of act.data) {
          if (!have.has(String(r.id))) main.data.push(r);
        }
      }
    } catch (_) { /* merge is best-effort — the main pool still works */ }
    return main;
  }
  return api().get_class_pool(String(code));
}

// Percent (0–100) of a stat's cap -> quality class.
// Thresholds reverse-engineered from the live site: great ≥96, good ≥90,
// fair ≥80, ok ≥50, poor <50. Blue (.q-better) is NOT part of this scale.
function qualityClass(pct) {
  if (pct >= 96) return 'q-great';
  if (pct >= 90) return 'q-good';
  if (pct >= 80) return 'q-fair';
  if (pct >= 50) return 'q-ok';
  return 'q-poor';
}

// Stat cell colored by % of the stat's cap (site formula); em-dash when zero.
function statCell(v, max) {
  const n = safeInt(v);
  if (n <= 0) return '<td class="stat stat_off">—</td>';
  const pct = (n / (safeInt(max) || 1000)) * 100;
  return `<td class="stat ${qualityClass(pct)}" title="${pct.toFixed(1)}%">${n}</td>`;
}

const fmtNum = (v) => (Number(v) || 0).toLocaleString();

// Precise "1 day, 3 hours, 42 minutes ago" from a unix timestamp — for hover
// tooltips on spawn age and dates (the visible text stays coarse). `verb` lets
// callers say "Spawned …" (default) or "Added …".
function agoText(ts, verb = 'Spawned') {
  const t = safeInt(ts);
  let secs = t > 0 ? Math.floor(Date.now() / 1000 - t) : 0;
  if (secs < 0) secs = 0;
  const d = Math.floor(secs / 86400); let rem = secs - d * 86400;
  const h = Math.floor(rem / 3600); rem -= h * 3600;
  const m = Math.floor(rem / 60);
  const parts = [];
  if (d) parts.push(d + (d === 1 ? ' day' : ' days'));
  if (h) parts.push(h + (h === 1 ? ' hour' : ' hours'));
  if (m || !parts.length) parts.push(m + (m === 1 ? ' minute' : ' minutes'));
  return `${verb} ${parts.join(', ')} ago`;
}

// Compact amount for tight cells: 4532100 -> "4.5m", 300000 -> "300k", 950 -> "950".
// Mirrors the 300k/4.5m shorthand used for stockpile amounts.
function fmtShort(v) {
  const n = Number(v) || 0;
  const a = Math.abs(n);
  if (a >= 1e9) return (n / 1e9).toFixed(a >= 1e10 ? 0 : 1).replace(/\.0$/, '') + 'b';
  if (a >= 1e6) return (n / 1e6).toFixed(a >= 1e7 ? 0 : 1).replace(/\.0$/, '') + 'm';
  if (a >= 1e3) return (n / 1e3).toFixed(a >= 1e4 ? 0 : 1).replace(/\.0$/, '') + 'k';
  return String(Math.round(n));
}

// Site rule (functions.php ecpu_clamp): 0 = unvoted, estimates floor at 1,
// in-spawn estimates cap at 2 (8 on Mustafar). Returns 0 for unvoted.
function ecpuClamp(cpu, active, mustafar) {
  let c = Number(cpu) || 0;
  if (c <= 0) return 0;
  if (c < 1) c = 1;
  if (active) c = Math.min(c, mustafar ? 8 : 2);
  return Math.floor(c);
}

// Amount shorthand: "300k" → 300000, "4m" → 4000000, "4.5m" → 4500000,
// "1.2b" → 1.2e9; commas tolerated ("300,000"). Returns NaN when unparseable.
function parseAmount(text) {
  const s = String(text).trim().toLowerCase().replace(/,/g, '');
  const m = s.match(/^(-?\d+(?:\.\d+)?)\s*([kmb])?$/);
  if (!m) return NaN;
  const mult = { k: 1e3, m: 1e6, b: 1e9 }[m[2]] || 1;
  return parseFloat(m[1]) * mult;
}

// Date format preference — 'us' MM/DD/YY or 'intl' DD/MM/YY (Settings).
// localStorage-cached so the very first paint already uses it.
let appDateFmt = localStorage.getItem('dateFormat') === 'intl' ? 'intl' : 'us';
function setDateFormat(fmt) {
  appDateFmt = fmt === 'intl' ? 'intl' : 'us';
  localStorage.setItem('dateFormat', appDateFmt);
}

// Timezone preference — '' = the device clock. Drives every absolute date the
// app shows (fmtDate) and the Home greeting's time of day. Settings.
let appTimeZone = localStorage.getItem('timeZone') || '';
function setTimeZone(tz) {
  appTimeZone = String(tz || '');
  try { new Intl.DateTimeFormat('en-US', { timeZone: appTimeZone || undefined }); } catch (_) { appTimeZone = ''; } // unknown id → device clock
  localStorage.setItem('timeZone', appTimeZone);
}

// Waypoint copy format — how a shared resource waypoint reads on the clipboard.
// Philosophy/Eponine: append the resource name + concentration so a pasted /wp
// isn't just bare coords. Configurable in Settings.
const WAYPOINT_FORMATS = ['coords', 'conc_name', 'name', 'name_conc'];
let appWaypointFormat = (function () {
  const v = localStorage.getItem('waypointFormat');
  return WAYPOINT_FORMATS.includes(v) ? v : 'conc_name'; // default: /wp … 94% Athmifegmenine
})();
function setWaypointFormat(fmt) {
  appWaypointFormat = WAYPOINT_FORMATS.includes(fmt) ? fmt : 'conc_name';
  localStorage.setItem('waypointFormat', appWaypointFormat);
}
// Build the clipboard string for a shared resource waypoint. `w` carries
// {waypoint, resource_name, concentration}; `resName` overrides the name.
function waypointCopyText(w, resName) {
  const base = String((w && w.waypoint) || '').trim();
  if (!base) return '';
  const name = String(resName || (w && w.resource_name) || '').trim();
  const conc = safeInt(w && w.concentration);
  const concStr = conc > 0 ? `${conc}%` : '';
  switch (appWaypointFormat) {
    case 'coords': return base;
    case 'name': return [base, name].filter(Boolean).join(' ');
    case 'name_conc': return [base, name, concStr].filter(Boolean).join(' ');
    case 'conc_name':
    default: return [base, concStr, name].filter(Boolean).join(' ');
  }
}

// Unix seconds OR a server "YYYY-MM-DD HH:MM:SS" string -> Date (null if neither).
// Server datetimes are UTC but arrive zoneless; WebKit can't parse the space form
// and a naive parse reads as LOCAL — normalise to T-form and pin to UTC.
function parseAnyDate(dt) {
  if (dt == null || dt === '') return null;
  // fractional epochs too — computed timestamps like hopper fullAt are floats,
  // and the old integer-only match let the raw number leak into the UI
  if (/^\d+(\.\d+)?$/.test(String(dt))) {
    const n = Math.floor(Number(dt));
    return n > 0 ? new Date(n * 1000) : null;
  }
  let str = String(dt).replace(' ', 'T');
  if (!/[zZ]|[+-]\d\d:?\d\d$/.test(str)) str += 'Z';
  const d = new Date(str);
  return Number.isNaN(d.getTime()) ? null : d;
}

// -> "06/14/26, 3:05 PM" (or "14/06/26, 15:05" international) — EVERY visual
// date goes through here so the Settings date-format pick applies everywhere
function fmtDate(ts) {
  const d = parseAnyDate(ts);
  if (!d) return String(ts ?? '');
  const opts = { month: '2-digit', day: '2-digit', year: '2-digit', hour: 'numeric', minute: '2-digit' };
  if (appTimeZone) opts.timeZone = appTimeZone;
  return d.toLocaleString(appDateFmt === 'intl' ? 'en-GB' : 'en-US', opts);
}

// Show a grid's loading overlay. The overlay is absolutely positioned inside
// .table-wrap (which is also the scroller), so it only covers the first
// viewport of content — scroll to the top so it covers what's on screen,
// which is where fresh results land anyway.
// A reload keeps your place: editing, filing or deleting a row half-way down
// a long grid used to throw you back to the top (Danvar). Only a change of
// VIEW starts the next load at the top — a filter or search in the page head,
// a pager button, a sort header, a tag filter. Capture phase, so the mark is
// down before the page's own handler kicks off the load.
function markGridReset(from) {
  from.closest('.page')?.querySelectorAll('.table-wrap').forEach((w) => { w.dataset.resetScroll = '1'; });
}
['change', 'input'].forEach((type) => document.addEventListener(type, (e) => {
  if (e.target.closest?.('.page-head')) markGridReset(e.target);
}, true));
document.addEventListener('click', (e) => {
  const t = e.target.closest?.('.pager button, .table-wrap thead th, .fac-tagbar button, .fac-tagbar [data-invtag]');
  if (t) markGridReset(t);
}, true);

function showGridLoading(sel) {
  const el = $(sel);
  el.hidden = false;
  const wrap = el.closest('.table-wrap');
  if (wrap && wrap.dataset.resetScroll) {
    delete wrap.dataset.resetScroll;
    wrap.scrollTo(0, 0);
  }
}

// Relative time ("2h ago") with the exact timestamp in the hover tip.
// Use anywhere a human-readable age is shown.
function fmtAgoTip(dt) {
  if (!dt) return '\u2014';
  return `<span title="${escapeHtml(fmtDate(dt))}">${fmtAgo(dt)}</span>`;
}

// Spawn-alert "What" cell. The server's detail is a sentence ("#1 for Composite Armor
// Segment and 4 more — new top spawn", "Rating 912 — high-rating spawn (900+ for Iron)")
// that crammed the column; show a tag + the gist on one line, the sentence on hover.
function annWhatHtml(detail, kind) {
  const d = String(detail || '');
  const tip = escapeHtml(d);
  let m = d.match(/^#(\d+) for (.+?)(?: and (\d+) more)?(?: — new top spawn)?$/);
  if (m) {
    return `<span class="ann-what" title="${tip}"><span class="ann-tag">#${m[1]}</span><span class="ann-name">${escapeHtml(m[2])}</span>${m[3] ? ` <span class="ann-more">+${m[3]}</span>` : ''}</span>`;
  }
  m = d.match(/^Rating (\d+)/);
  if (m) return `<span class="ann-what" title="${tip}"><span class="ann-tag is-hot">Hot</span><span class="ann-name">Rating ${m[1]}</span></span>`;
  const tag = kind === 'hot' ? '<span class="ann-tag is-hot">Hot</span>' : (kind ? '<span class="ann-tag">Top</span>' : '');
  return `<span class="ann-what" title="${tip}">${tag}<span class="ann-name">${escapeHtml(d)}</span></span>`;
}

// Clipboard write with the execCommand fallback WKWebView sometimes needs;
// toasts the given message on success either way.
async function copyTextToClipboard(text, msg) {
  try {
    await navigator.clipboard.writeText(text);
  } catch (_) {
    const ta = document.createElement('textarea');
    ta.value = text; document.body.appendChild(ta);
    ta.select(); document.execCommand('copy'); ta.remove();
  }
  toast(msg);
}

// Transient toast, bottom-center (id #toast; class avoids Bootstrap's .toast)
let _toastTimer = null;
function toast(msg, ok = true) {
  let el = document.getElementById('toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toast';
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.className = `toast-msg ${ok ? 'ok' : 'err'} show`;
  clearTimeout(_toastTimer);
  _toastTimer = setTimeout(() => el.classList.remove('show'), 2500);
}

// toast with one action button (Undo) — stays up longer and takes clicks
function toastAction(msg, label, fn, ok = true) {
  toast(msg, ok);
  const el = document.getElementById('toast');
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'toast-act';
  btn.textContent = label;
  btn.addEventListener('click', () => { el.classList.remove('show', 'has-act'); clearTimeout(_toastTimer); fn(); });
  el.append(' ', btn);
  el.classList.add('has-act');
  clearTimeout(_toastTimer);
  _toastTimer = setTimeout(() => el.classList.remove('show', 'has-act'), 8000);
}

// Matches the API's 401 bodies: "Invalid API key" / "Missing API key"
const isAuthError = (err) => /api key/i.test(String(err || ''));

// Surface auth failures as the full-screen key gate (defined in app.js).
function checkAuthError(err) {
  if (typeof gateOnUnsupported === 'function' && gateOnUnsupported(err)) return; // the server says this app is too old
  if (isAuthError(err)) showKeyGate(String(err));
}

const IN_STOCK_TITLE = 'In stockpile — click to remove';
const ADD_TITLE = 'Add to stockpile — ⌘/Ctrl-click to set amount + CPU';

// Stockpile toggle cell for grid rows; shows ✓ when the resource is already stocked.
function addCellHtml(id, name) {
  const inStock = typeof stkState !== 'undefined' && stkState.resourceIds.has(String(id));
  return `<td class="pin-cell add-cell ${inStock ? 'in-stock' : ''}" data-add="${id}"
    data-name="${escapeHtml(name || '')}" title="${inStock ? IN_STOCK_TITLE : ADD_TITLE}">
    <i class="fa-solid ${inStock ? 'fa-check add-ok' : 'fa-plus'}"></i></td>`;
}

// Sync every visible [data-add] cell with the current stockpile membership set.
function refreshAddIcons() {
  if (typeof stkState === 'undefined') return;
  document.querySelectorAll('[data-add]').forEach((cell) => {
    const inStock = stkState.resourceIds.has(String(cell.dataset.add));
    cell.classList.toggle('in-stock', inStock);
    cell.title = inStock ? IN_STOCK_TITLE : ADD_TITLE;
    const i = cell.querySelector('i');
    if (i) i.className = `fa-solid ${inStock ? 'fa-check add-ok' : 'fa-plus'}`;
  });
}

// Remove by resource id — looks up the stockpile entry from the synced set.
async function removeFromStockpileByResource(resourceId, name) {
  if (typeof stkState === 'undefined') return { ok: false, error: 'not ready' };
  const idx = stkState.items.findIndex((i) => String(i.id) === String(resourceId));
  if (idx < 0) {
    toast(`${name || 'Resource'} isn't in the synced stockpile yet — try the refresh button`, false);
    return { ok: false, error: 'not found' };
  }
  const item = stkState.items[idx];
  let res;
  try { res = await api().remove_from_stockpile(item.stockpile_id); }
  catch (e) { res = { ok: false, error: String(e) }; }
  try { api().log_js('info', `remove rid=${resourceId} sid=${item.stockpile_id} -> ok=${res.ok} err=${res.error}`); } catch (_) { /* ignore */ }
  if (res.ok) {
    stkState.items.splice(idx, 1);
    stkState.resourceIds.delete(String(resourceId));
    renderStockpile();
    refreshAddIcons();
    toast(`${item.name} removed from stockpile`);
  } else {
    toast(`Couldn't remove ${item.name}: ${res.error || 'server error'}`, false);
    checkAuthError(res.error);
  }
  return res;
}

// Shared click handler for [data-add] cells (event optional).
//  ✓ in-stock  → removal, gated behind a confirming second click
//  + add       → instant add, or ⌘/Ctrl-click opens the amount+CPU dialog
async function handleAddCellClick(addCell, event) {
  if (addCell.classList.contains('in-stock')) {
    // Removal is destructive — arm on the first click, act on the second.
    if (!confirmArm(addCell, 'Click again to remove from stockpile')) return;
    addCell.classList.remove('confirm-del'); // stop the pulse now that it's confirmed
    const icon = addCell.querySelector('i');
    if (icon) icon.className = 'fa-solid fa-hourglass-half';
    await removeFromStockpileByResource(addCell.dataset.add, addCell.dataset.name);
    refreshAddIcons();
    return;
  }
  if (event && (event.metaKey || event.ctrlKey)) {
    openStockpileAddDialog(addCell.dataset.add, addCell.dataset.name, refreshAddIcons);
    return;
  }
  const icon = addCell.querySelector('i');
  if (icon) icon.className = 'fa-solid fa-hourglass-half';
  await addToStockpile(addCell.dataset.add, addCell.dataset.name);
  refreshAddIcons(); // settles the icon whatever happened
}

// ---- Wishlist toggles (mirror of the stockpile cell pattern) ----

function wishCellHtml(id, name) {
  const wished = typeof wishState !== 'undefined' && wishState.resourceIds.has(String(id));
  return `<td class="pin-cell wish-cell ${wished ? 'in-wish' : ''}" data-wish="${id}"
    data-name="${escapeHtml(name || '')}" title="${wished ? 'On wishlist — click to remove' : 'Add to wishlist'}">
    <i class="fa-${wished ? 'solid' : 'regular'} fa-heart"></i></td>`;
}

function refreshWishIcons() {
  if (typeof wishState === 'undefined') return;
  document.querySelectorAll('[data-wish]').forEach((cell) => {
    const wished = wishState.resourceIds.has(String(cell.dataset.wish));
    cell.classList.toggle('in-wish', wished);
    cell.title = wished ? 'On wishlist — click to remove' : 'Add to wishlist';
    const i = cell.querySelector('i');
    if (i) i.className = `fa-${wished ? 'solid' : 'regular'} fa-heart`;
  });
}

async function addToWishlist(resourceId, name) {
  let res;
  try { res = await api().add_to_wishlist(resourceId); }
  catch (e) { res = { ok: false, error: String(e) }; }
  if (res.ok) {
    toast(`${name || 'Resource'} added to wishlist`);
    wishState.resourceIds.add(String(resourceId)); // optimistic; sync confirms
    refreshWishIcons();
    syncWishlist();
  } else {
    // 409 explains which list it's already on — show it verbatim
    toast(`Couldn't add ${name || 'resource'}: ${res.error || 'server error'}`, false);
    checkAuthError(res.error);
  }
  return res;
}

async function removeFromWishlistByResource(resourceId, name) {
  if (typeof wishState === 'undefined') return { ok: false, error: 'not ready' };
  const idx = wishState.items.findIndex((i) => String(i.id) === String(resourceId));
  if (idx < 0) {
    toast(`${name || 'Resource'} isn't in the synced wishlist yet — try the refresh button`, false);
    return { ok: false, error: 'not found' };
  }
  const item = wishState.items[idx];
  let res;
  try { res = await api().remove_from_wishlist(item.wishlist_id); }
  catch (e) { res = { ok: false, error: String(e) }; }
  if (res.ok) {
    wishState.items.splice(idx, 1);
    wishState.resourceIds.delete(String(resourceId));
    renderWishlist();
    refreshWishIcons();
    toast(`${item.name} removed from wishlist`);
  } else {
    toast(`Couldn't remove ${item.name}: ${res.error || 'server error'}`, false);
    checkAuthError(res.error);
  }
  return res;
}

async function handleWishCellClick(cell) {
  const icon = cell.querySelector('i');
  const wished = cell.classList.contains('in-wish');
  icon.className = 'fa-solid fa-hourglass-half';
  if (wished) await removeFromWishlistByResource(cell.dataset.wish, cell.dataset.name);
  else await addToWishlist(cell.dataset.wish, cell.dataset.name);
  refreshWishIcons();
}

// Add a resource to the stockpile (used by resources grid, schematic page, resource page).
// opts (optional): { stock, my_cpu } — initial amount / cost-per-unit applied right
// after the add. Either may be omitted; both omitted = a plain add.
async function addToStockpile(resourceId, name, opts) {
  // One-list rule: a wished resource gets PROMOTED instead of re-added.
  let res = null;
  let promoted = false;
  if (typeof wishState !== 'undefined' && wishState.resourceIds.has(String(resourceId))) {
    const idx = wishState.items.findIndex((i) => String(i.id) === String(resourceId));
    if (idx >= 0) { res = await promoteWishItem(idx); promoted = true; }
  }
  if (!promoted) {
    try { res = await api().add_to_stockpile(resourceId); }
    catch (e) { res = { ok: false, error: String(e) }; }
    if (!res.ok && /already in stockpile/i.test(res.error || '')) {
      // One-list quirk: the server keeps wishlist + stockpile in ONE table, so
      // a WISHLISTED resource 409s as "already in stockpile" — misleading when
      // our local wishlist state was stale (fresh boot, hopper-empty flow).
      // Resync and promote: what the branch above would have done.
      try { await syncWishlist(); } catch (_) { /* offline — keep the 409 */ }
      if (typeof wishState !== 'undefined') {
        const idx = wishState.items.findIndex((i) => String(i.id) === String(resourceId));
        if (idx >= 0) { res = await promoteWishItem(idx); promoted = true; }
      }
    }
    if (!promoted) {
      if (res.ok) {
        toast(`${name || 'Resource'} added to stockpile`);
        if (typeof stkState !== 'undefined') {
          stkState.resourceIds.add(String(resourceId)); // optimistic; sync below confirms
          refreshAddIcons();
        }
      } else {
        toast(`Couldn't add ${name || 'resource'}: ${res.error || 'server error'}`, false);
        checkAuthError(res.error);
        return res;
      }
    }
  }
  if (typeof stkState !== 'undefined' && res && res.ok) {
    const hasInitial = opts && (opts.stock != null || opts.my_cpu !== undefined);
    if (hasInitial) await applyStockpileInitial(resourceId, opts); // syncs, then sets values
    else if (!promoted) syncStockpile(); // promote already synced
  }
  return res;
}

// After an add/promote, push the dialog's initial amount / CPU onto the fresh row.
// Needs the server-assigned stockpile_id, so it syncs first, then updates.
async function applyStockpileInitial(resourceId, opts) {
  await syncStockpile();
  const item = stkState.items.find((i) => String(i.id) === String(resourceId));
  if (!item) return;
  const stock = opts.stock != null ? opts.stock : null;
  try {
    // update_stockpile(sid, stock, my_cpu); my_cpu defaults server-side when omitted
    const res = opts.my_cpu !== undefined
      ? await api().update_stockpile(item.stockpile_id, stock, opts.my_cpu)
      : await api().update_stockpile(item.stockpile_id, stock);
    if (res && res.ok) {
      if (stock != null) item.stock = stock;
      if (opts.my_cpu !== undefined) item.my_cpu = opts.my_cpu;
      if (typeof renderStockpile === 'function') renderStockpile();
      const bits = [];
      if (stock != null) bits.push(`amount ${fmtNum(stock)}`);
      if (opts.my_cpu !== undefined) bits.push(`CPU ${opts.my_cpu}`);
      if (bits.length) toast(`${item.name}: ${bits.join(', ')} set`);
    }
  } catch (_) { /* the add already succeeded — leave initial values unset */ }
}

// Shared "Add to Stockpile" dialog. Amount + CPU are optional; cancelling or
// leaving both blank still stockpiles the resource (only the initial values differ).
// onDone (optional) fires after the add resolves — used to refresh button state.
function openStockpileAddDialog(resourceId, name, onDone, prefill) {
  const modal = $('#stk-add-modal');
  if (!modal) { addToStockpile(resourceId, name).then(() => onDone && onDone()); return; }
  $('#stk-add-title').textContent = name || 'this resource';
  const amountInput = $('#stk-add-amount');
  const cpuInput = $('#stk-add-cpu');
  // prefill.stock: e.g. the scanner's Resource Quantity — shown pre-selected
  // so it's one Enter to accept and typing replaces it wholesale.
  amountInput.value = prefill && prefill.stock != null ? String(prefill.stock) : '';
  cpuInput.value = '';
  modal.hidden = false;
  amountInput.focus();
  if (amountInput.value) amountInput.select();

  let done = false;
  // withValues=false (cancel/backdrop/Esc): add with no initial amount/CPU.
  const commit = async (withValues) => {
    if (done) return;
    done = true;
    cleanup();
    modal.hidden = true;
    let opts;
    if (withValues) {
      opts = {};
      const rawAmt = amountInput.value.trim();
      if (rawAmt !== '') {
        const parsed = Math.round(parseAmount(rawAmt));
        if (Number.isNaN(parsed)) toast(`Couldn't read "${rawAmt}" — try 300000, 300k, or 4.5m`, false);
        else opts.stock = parsed;
      }
      const rawCpu = cpuInput.value.trim();
      if (rawCpu !== '') {
        const cpu = Number(rawCpu);
        if (Number.isNaN(cpu) || cpu < 0) toast(`"${rawCpu}" isn't a cost — use a number like 2 or 4.5`, false);
        else opts.my_cpu = cpu;
      }
    }
    await addToStockpile(resourceId, name, opts);
    if (onDone) onDone();
  };

  const onKey = (e) => {
    if (e.key === 'Enter') commit(true);
    else if (e.key === 'Escape') commit(false);
  };
  const onBackdrop = (e) => { if (e.target === modal) commit(false); };
  const onSave = () => commit(true);
  const onCancel = () => commit(false);
  function cleanup() {
    modal.removeEventListener('keydown', onKey);
    modal.removeEventListener('click', onBackdrop);
    $('#stk-add-confirm').removeEventListener('click', onSave);
    $('#stk-add-cancel').removeEventListener('click', onCancel);
  }
  modal.addEventListener('keydown', onKey);
  modal.addEventListener('click', onBackdrop);
  $('#stk-add-confirm').addEventListener('click', onSave);
  $('#stk-add-cancel').addEventListener('click', onCancel);
}

// WKWebView never renders native title="" tooltips — this replaces them all.
// Titles migrate lazily to data-tip on first hover, so dynamically re-rendered
// rows and JS-updated titles keep working with zero call-site changes.
function initTooltips() {
  const tip = document.createElement('div');
  tip.className = 'app-tip';
  tip.hidden = true;
  document.body.appendChild(tip);

  document.addEventListener('mouseover', (e) => {
    const el = e.target.closest?.('[title], [data-tip], [data-richtip], [data-help]');
    if (!el) { tip.hidden = true; return; }
    if (el.hasAttribute('title')) {
      el.dataset.tip = el.getAttribute('title');
      el.removeAttribute('title');
    }
    // data-richtip carries pre-built (already-escaped) HTML — the multi-line
    // resource cards; data-tip stays plain text
    const rich = el.dataset.richtip;
    // help icons keep their summary in the topic registry rather than the
    // markup, so it stays right when a topic is edited. Looked up per hover,
    // never stamped onto the element — topics can load in after this point.
    let text = el.dataset.tip;
    if (!text && el.dataset.help && typeof helpSummary === 'function') text = helpSummary(el.dataset.help);
    if (!rich && !text) { tip.hidden = true; return; }
    tip.classList.toggle('app-tip-rich', !!rich);
    if (rich) tip.innerHTML = rich; else tip.textContent = text;
    tip.hidden = false;
    const r = el.getBoundingClientRect();
    const tw = tip.offsetWidth;
    const th = tip.offsetHeight;
    let x, y;
    if (rich) {
      // dock beside the cell's CONTENT (a Range rect ends where the text ends,
      // not where the padded column ends), arrow pointing back at it
      let a = r;
      try {
        const range = document.createRange();
        range.selectNodeContents(el);
        const tr = range.getBoundingClientRect();
        if (tr.width || tr.height) a = tr;
      } catch (_) { /* fall back to the element rect */ }
      x = a.right + 12;
      let side = 'right';
      if (x + tw > window.innerWidth - 6) { x = Math.max(6, a.left - tw - 12); side = 'left'; }
      y = Math.max(4, Math.min(window.innerHeight - th - 4, a.top + a.height / 2 - th / 2));
      tip.classList.toggle('tip-side-right', side === 'right');
      tip.classList.toggle('tip-side-left', side === 'left');
    } else {
      x = Math.max(6, Math.min(window.innerWidth - tw - 6, r.left + r.width / 2 - tw / 2));
      y = r.top - th - 6 < 4 ? r.bottom + 6 : r.top - th - 6;
    }
    tip.style.left = `${x}px`;
    tip.style.top = `${y}px`;
  });
  document.addEventListener('mouseout', () => { tip.hidden = true; });
  document.addEventListener('click', () => { tip.hidden = true; }, true);
}

// Two-step destructive click: first arms the cell (red pulse), second within
// 2.5s confirms. Returns true only on the confirming click.
function confirmArm(cell, title = 'Click again to confirm delete') {
  if (cell.classList.contains('confirm-del')) return true;
  cell.classList.add('confirm-del');
  const prev = cell.title;
  cell.title = title;
  setTimeout(() => {
    cell.classList.remove('confirm-del');
    cell.title = prev;
  }, 2500);
  return false;
}

// Pre-reserve the width the armed "Confirm …?" label needs as a min-width, so arming
// never resizes the button. Measured with an off-screen ghost that is removed right
// away — a persistent ghost would become a stray flex item inside the (flex) button
// and add a phantom gap. Call after (re)writing a confirm button's label.
function reserveConfirmWidth(btn, label = 'Confirm remove?') {
  const ghost = document.createElement('span');
  ghost.style.cssText = 'position:absolute;left:-9999px;white-space:nowrap;';
  ghost.innerHTML = `<i class="fa-solid fa-triangle-exclamation"></i> ${label}`;
  btn.appendChild(ghost);
  const content = ghost.offsetWidth;
  ghost.remove();
  const cs = getComputedStyle(btn);
  const padX = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight)
    + parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth);
  btn.style.minWidth = `${Math.ceil(content + padX)}px`;
}

// Labeled-button confirm: label flips to "Confirm …?" with a draining
// background bar showing the window; reverts quietly on timeout.
// Returns true only on the confirming click.
function confirmArmLabeled(btn, label = 'Confirm remove?') {
  if (btn.classList.contains('confirming')) {
    clearTimeout(btn._confirmTimer);
    btn.classList.remove('confirming');
    btn.style.width = '';
    // restore synchronously — a leftover absolute .confirm-bar without the
    // .confirming positioning context paints a huge red flash
    btn.innerHTML = btn._confirmOrig || btn.innerHTML;
    return true;
  }
  const orig = btn.innerHTML;
  btn._confirmOrig = orig;
  const idleWidth = btn.offsetWidth;
  btn.classList.add('confirming');
  btn.innerHTML = `<span class="confirm-bar"></span>
    <span class="confirm-label"><i class="fa-solid fa-triangle-exclamation"></i> ${label}</span>`;
  // lock the width so the countdown doesn't jitter under the cursor, but never
  // below what the confirm label needs — .confirming's overflow:hidden would clip it
  btn.style.width = '';
  btn.style.width = `${Math.max(idleWidth, btn.offsetWidth)}px`;
  btn._confirmTimer = setTimeout(() => {
    btn.classList.remove('confirming');
    btn.style.width = '';
    btn.innerHTML = orig;
  }, 2500);
  return false;
}

// Promise-based confirmation DIALOG — the app's standard for destructive
// actions (delete / bulk delete). Resolves true on confirm, false otherwise.
// Prefer this over the inline confirmArm morph for anything irreversible.
let _confirmResolve = null;
let _confirmWired = false;
function confirmDialog(opts = {}) {
  const o = typeof opts === 'string' ? { message: opts } : opts;
  const modal = $('#confirm-dialog');
  if (!modal) return Promise.resolve(window.confirm(o.message || 'Are you sure?'));
  $('#confirm-title').textContent = o.title || 'Are you sure?';
  $('#confirm-msg').textContent = o.message || '';
  // icon: a Font Awesome name for a non-delete confirm (e.g. 'fa-paper-plane'); delete by default
  const icon = /^fa-[a-z0-9-]+$/.test(o.icon || '') ? o.icon : 'fa-trash-can';
  $('#confirm-ok').innerHTML = o.confirmLabel
    ? `<i class="fa-solid ${icon}"></i> ${escapeHtml(o.confirmLabel)}`
    : `<i class="fa-solid ${icon}"></i> Delete`;
  $('#confirm-cancel').textContent = o.cancelLabel || 'Cancel';   // e.g. 'Later'; reset every call
  if (!_confirmWired) {
    _confirmWired = true;
    const close = (val) => { modal.hidden = true; const r = _confirmResolve; _confirmResolve = null; if (r) r(val); };
    $('#confirm-ok').addEventListener('click', () => close(true));
    $('#confirm-cancel').addEventListener('click', () => close(false));
    modal.addEventListener('click', (e) => { if (e.target === modal) close(false); });
    document.addEventListener('keydown', (e) => { if (!modal.hidden && e.key === 'Escape') close(false); });
  }
  modal.hidden = false;
  return new Promise((resolve) => { _confirmResolve = resolve; });
}

// ---- rich notes (the Lab's mini-WYSIWYG, shared by every notes dialog) ----
// contenteditable + a bold/italic/underline/lists toolbar. Values are
// serialized sanitized HTML; labNotesHtml/labSanitizeHtml/labNotesText
// (lab.js, loaded app-wide) handle rendering, sanitizing and text previews.

function wireRichToolbar(scopeEl) {
  scopeEl.querySelectorAll('.lab-notes-toolbar [data-cmd]').forEach((btn) => {
    btn.addEventListener('mousedown', (e) => {
      e.preventDefault(); // keep the editor's selection/focus
      document.execCommand(btn.dataset.cmd, false, null);
    });
  });
}

// editor -> storable value: sanitized HTML, or '' when it only LOOKS empty
function richNotesValue(editor) {
  const html = labSanitizeHtml(editor.innerHTML);
  const d = document.createElement('div');
  d.innerHTML = html;
  return d.textContent.trim() ? html : '';
}

// Close a modal on a TRUE backdrop click. A text-selection swipe that ends over
// the backdrop fires a click whose target is the backdrop — so require the
// press to have started there too, or selecting text in a field closes the dialog.
function bindBackdropClose(modal, close) {
  let armed = false;
  modal.addEventListener('mousedown', (e) => { armed = e.target === modal; });
  modal.addEventListener('click', (e) => {
    if (e.target === modal && armed) close(e);
    armed = false;
  });
}

// ---- list groups (stockpile-style folders, api/groups.php) -----------------
// Generic folders shared by Harvesters and Factories: real server rows, so a
// group exists while empty, renames in one place, and members carry group_id.

const grpApi = (body) => apiFetch('POST', 'api/groups.php', { data: body });

async function grpList(kind) {
  try {
    const r = await apiFetch('GET', 'api/groups.php', { params: { kind } });
    return (r.ok && r.data && r.data.groups) || [];
  } catch (_) { return []; }  // older site deploy — pages just render flat
}

// section header bar, styled to match My Stockpile's folder rows: accent
// stripe, click anywhere collapses, name renames inline, trash (far right)
// deletes — members fall back to Unfiled. key 'un' = the fixed Unfiled
// section (never deletable or draggable). Real groups drag to reorder.
// nest (optional, nested folders): { depth, total, canSub } — as grpTableHeaderHtml
function grpHeaderHtml(key, name, count, collapsed, noun = 'items', nest = null) {
  const real = key !== 'un';
  const depth = nest ? safeInt(nest.depth) : 0;
  const total = nest && nest.total != null ? safeInt(nest.total) : count;
  const countTip = total > count ? ` title="${count} here, ${total - count} in subgroups"` : '';
  return `<div class="grp-hd${real ? ' stk-group-draggable' : ''}${depth ? ' grp-sub' : ''}" data-grpkey="${key}"${real ? ' draggable="true"' : ''}>
    ${depth ? '<i class="fa-solid fa-turn-up fa-rotate-90 grp-sub-ico"></i>' : ''}
    ${real
      ? `<span class="grp-name" data-grprename="${key}" title="Click to rename">${escapeHtml(name)}</span>`
      : `<span class="grp-name grp-name-unfiled">${escapeHtml(name)}</span>`}
    <span class="grp-count"${countTip}>${total} item${total === 1 ? '' : 's'}</span>
    <i class="fa-solid ${collapsed ? 'fa-caret-right' : 'fa-caret-down'} grp-caret" data-grptoggle="${key}" title="${collapsed ? 'Expand' : 'Collapse'}"></i>
    ${real && nest && nest.canSub
      ? `<button class="grp-del grp-subadd" data-grpsub="${key}" title="New subgroup inside ${escapeHtml(name)}"><i class="fa-solid fa-folder-plus"></i></button>` : ''}
    ${real
      ? `<button class="grp-del${nest && nest.canSub ? ' grp-del-after' : ''}" data-grpdel="${key}" title="Delete group — its ${noun} ${depth ? 'move up to the folder above' : 'become Unfiled'}"><i class="fa-solid fa-trash-can"></i></button>`
      : ''}
  </div>`;
}

// swap a header's name span for an input; commit on blur/Enter, cancel on Esc.
// persist(g, name) overrides where the rename is saved (default: groups API) —
// stockpile buckets pass their own endpoint.
function grpBeginRename(listSel, key, g, rerender, persist) {
  const span = $(`${listSel} [data-grprename="${key}"]`);
  if (!span || !g) return;
  span.outerHTML = `<input type="text" class="form-control filter-input grp-rename-input"
    data-grprenamein="${key}" value="${escapeHtml(g.name)}" maxlength="64" spellcheck="false">`;
  const input = $(`${listSel} [data-grprenamein="${key}"]`);
  input.focus();
  input.select();
  input.addEventListener('blur', async () => {
    const name = input.value.trim();
    if (name && name !== g.name) {
      g.name = name; // optimistic
      await (persist ? persist(g, name) : grpApi({ action: 'rename', id: g.id, name }));
    }
    rerender();
  });
  input.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') input.blur();
    if (ev.key === 'Escape') { input.value = g.name; input.blur(); }
  });
}

// merge comma-string tags: existing + typed, deduped case-insensitively,
// existing casing and order preserved — bulk "Add tags" never clobbers
function mergeTags(existing, typed) {
  const out = [];
  const seen = new Set();
  [...String(existing || '').split(','), ...String(typed || '').split(',')].forEach((t) => {
    const tag = t.trim();
    if (!tag) return;
    const k = tag.toLowerCase();
    if (seen.has(k)) return;
    seen.add(k);
    out.push(tag);
  });
  return out.join(', ');
}

// ---- ONE folder-header wiring for every page -------------------------------
// My Inventory is the gold standard: click anywhere on a header collapses it,
// the name renames inline, the trash deletes (armed confirm), and dragging a
// header reorders the folders (drop on Unfiled = send to the end). Handles
// both table-row headers (grpTableHeaderHtml) and card-section headers
// (grpHeaderHtml) — both carry data-grpkey. Header drags bind in the CAPTURE
// phase and stop propagation, so each page's own row/card drag handlers never
// see them.
//   opts: {
//     groups()      -> [{id, name, sort_order}]   (buckets work too)
//     collapsed()   -> Set of collapsed keys      (mutated in place)
//     render()      -> repaint the page
//     onDelete(key)                               (remove + unfile + render)
//     onReorder(ids) -> Promise (optional; default groups-API reorder)
//     persistRename(g, name) -> Promise (optional; default groups-API rename)
//     unfiledKey    (optional; default 'un')
//     onSubgroup(key)        (optional, nested pages: the header's New subgroup button)
//     onNest(key, parentKey) -> Promise<bool> (optional, nested pages: move a folder
//                            under another, '' = top level; enables drop-into)
//   }
function grpWireGroups(listSel, o) {
  const unfiled = o.unfiledKey || 'un';
  let dragKey = null;
  const clearHover = () => $(listSel).querySelectorAll('.stk-reorder-over, .grp-nest-over')
    .forEach((el) => el.classList.remove('stk-reorder-over', 'grp-nest-over'));
  // nested pages (o.onNest): the top third of a header drops BEFORE it (beside it, same
  // parent); the rest drops INTO it (a subfolder). Unfiled / non-folders take before only.
  const nestable = (hd) => o.onNest && /^\d+$/.test(hd.dataset.grpkey);
  const intoZone = (hd, e) => nestable(hd) && e.clientY > hd.getBoundingClientRect().top + hd.getBoundingClientRect().height / 3;

  async function reorder(from, target) {
    if (String(from) === String(target)) return;
    const list = [...o.groups()].sort((a, b) =>
      (a.sort_order - b.sort_order) || String(a.name).localeCompare(String(b.name)));
    const i = list.findIndex((g) => String(g.id) === String(from));
    if (i < 0) return;
    const [moved] = list.splice(i, 1);
    let to = String(target) === unfiled ? list.length
      : list.findIndex((g) => String(g.id) === String(target));
    if (to < 0) to = list.length;
    // nested: dropping beside a folder makes it that folder's sibling
    if (o.onNest) {
      const tgt = list[to];
      const pid = tgt ? grpPid(tgt) : '';
      if (pid !== grpPid(moved) && !(await o.onNest(String(moved.id), pid))) { o.render(); return; }
    }
    list.splice(to, 0, moved);
    list.forEach((g, k) => { g.sort_order = k; });
    o.render();
    const ids = list.map((g) => g.id);
    const res = await (o.onReorder ? o.onReorder(ids) : grpApi({ action: 'reorder', ids }));
    if (res && res.ok === false) toast(res.error || 'Could not save the folder order — site update pending?', false);
  }

  $(listSel).addEventListener('click', (e) => {
    const hd = e.target.closest('[data-grpkey]');
    if (!hd) return;
    if (e.target.closest('[data-grprenamein]')) return; // typing in the rename box
    const ren = e.target.closest('[data-grprename]');
    if (ren) {
      const key = ren.dataset.grprename;
      grpBeginRename(listSel, key, o.groups().find((g) => String(g.id) === String(key)),
        o.render, o.persistRename);
      return;
    }
    const sub = e.target.closest('[data-grpsub]');
    if (sub && o.onSubgroup) { o.onSubgroup(sub.dataset.grpsub); return; }
    const del = e.target.closest('[data-grpdel]');
    if (del) {
      if (!confirmArmLabeled(del, 'Delete group?')) return;
      o.onDelete(del.dataset.grpdel);
      return;
    }
    if (e.target.closest('button, a, input')) return; // other header controls keep their jobs
    const key = hd.dataset.grpkey;
    const c = o.collapsed();
    c.has(key) ? c.delete(key) : c.add(key);
    o.render();
  });

  $(listSel).addEventListener('dragstart', (e) => {
    const hd = e.target.closest('[data-grpkey][draggable="true"]');
    if (!hd || e.target.closest('[data-grpdel],[data-grprenamein]')) return;
    dragKey = hd.dataset.grpkey;
    e.stopPropagation();
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', 'group:' + dragKey);
    const name = hd.querySelector('.stk-group-name, .grp-name');
    const ghost = document.createElement('div');
    ghost.className = 'stk-drag-ghost';
    ghost.textContent = name ? name.textContent : 'folder';
    document.body.appendChild(ghost);
    e.dataTransfer.setDragImage(ghost, -12, -8);
    setTimeout(() => ghost.remove(), 0);
  }, true);
  $(listSel).addEventListener('dragover', (e) => {
    if (!dragKey) return;
    e.stopPropagation();
    const hd = e.target.closest('[data-grpkey]');
    if (!hd || hd.dataset.grpkey === dragKey) { clearHover(); return; }
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    clearHover();
    hd.classList.add(intoZone(hd, e) ? 'grp-nest-over' : 'stk-reorder-over');
  }, true);
  $(listSel).addEventListener('drop', (e) => {
    if (!dragKey) return;
    e.stopPropagation();
    const hd = e.target.closest('[data-grpkey]');
    clearHover();
    if (hd) {
      e.preventDefault();
      if (intoZone(hd, e)) o.onNest(dragKey, hd.dataset.grpkey).then((ok) => { if (ok) o.render(); });
      else reorder(dragKey, hd.dataset.grpkey);
    }
    dragKey = null;
  }, true);
  $(listSel).addEventListener('dragend', (e) => {
    if (!dragKey) return;
    e.stopPropagation();
    dragKey = null;
    clearHover();
  }, true);

  return { dragging: () => dragKey };
}

// stockpile-look folder row for TABLE pages (My Schematics / My Inventory):
// identical structure and classes to My Stockpile's stk-group rows, with the
// generic data-grp* hooks the shared handlers use. Trash sits in a trailing
// pin-cell so it lines up with each grid's per-row action column.
// nest (optional, nested folders): { depth, total, canSub } — depth indents the
// name under its parent, total counts the subfolders' items too, canSub adds the
// New subgroup button beside the trash
function grpTableHeaderHtml(key, name, count, collapsed, deletable, colTotal, actionsCls = 'pin-cell', draggable = false, selectable = false, nest = null, metaHtml = '') {
  const nameHtml = deletable
    ? `<span class="stk-group-name" data-grprename="${key}" title="Click to rename">${escapeHtml(name)}</span>`
    : `<span class="stk-group-name stk-group-unfiled">${escapeHtml(name)}</span>`;
  // the trailing cell must MATCH the grid's own last column (pin-cell for
  // single-icon columns, col-actions for button rows) — a narrow pin-cell
  // header on a wide actions column squeezes the buttons into a stack. In a
  // col-actions column the delete is a standard 28px btn-icon and the cell
  // right-aligns, so it sits exactly over the per-row trash icons.
  const btnCls = actionsCls === 'col-actions' ? 'btn btn-icon stk-bucket-del' : 'stk-bucket-del';
  const depth = nest ? safeInt(nest.depth) : 0;
  const subBtn = nest && nest.canSub
    ? `<button class="${btnCls} grp-subadd" data-grpsub="${key}" title="New subgroup inside ${escapeHtml(name)}"><i class="fa-solid fa-folder-plus"></i></button>` : '';
  // a narrow pin-cell column holds one icon: there the button rides the main cell's right edge
  const subInMain = subBtn && actionsCls !== 'col-actions';
  const delCell = deletable
    ? `<td class="${actionsCls}">${subInMain ? '' : subBtn}<button class="${btnCls}" data-grpdel="${key}" title="Delete group (its items ${depth ? 'move up to the folder above' : 'become Unfiled'})"><i class="fa-solid fa-trash-can"></i></button></td>`
    : `<td class="${actionsCls}"></td>`;
  const total = nest && nest.total != null ? safeInt(nest.total) : count;
  const countTip = total > count ? ` title="${count} here, ${total - count} in subgroups"` : '';
  return `<tr class="stk-group${draggable ? ' stk-group-draggable' : ''}${depth ? ' grp-sub' : ''}" data-grpkey="${key}"${draggable ? ' draggable="true"' : ''}>
    <td colspan="${colTotal - 1}">
      <div class="stk-group-main">
        <span class="stk-group-left">
          ${selectable ? `<input type="checkbox" class="grp-selall" data-grpselect="${key}" title="Select everything in this group">` : ''}
          ${depth ? `<span class="grp-indent" style="width:${(depth - 1) * 22}px"></span><i class="fa-solid fa-turn-up fa-rotate-90 grp-sub-ico"></i>` : ''}
          ${nameHtml}
          <span class="stk-group-count"${countTip}>${total} item${total === 1 ? '' : 's'}</span>${metaHtml}
          <i class="fa-solid ${collapsed ? 'fa-caret-right' : 'fa-caret-down'} stk-caret stk-caret-trail" data-grptoggle="${key}"></i>
        </span>${subInMain ? subBtn.replace('grp-subadd', 'grp-subadd grp-subadd-main') : ''}
      </div>
    </td>
    ${delCell}
  </tr>`;
}

// split items into ordered sections: one per group (sort_order), Ungrouped
// last. Ungrouped also swallows members whose group vanished. getGid reads the
// member's group id. The 'un' section only appears when it has members or is
// the only section.
// nested = folders inside folders (parent_id): sections come depth-first, each with
// depth, parent (key, '' = top) and total (its items plus every subfolder's).
function grpSections(groups, items, getGid, nested = false) {
  const ordered = nested ? grpTree(groups).map((t) => t.g)
    : [...groups].sort((a, b) => (a.sort_order - b.sort_order) || a.name.localeCompare(b.name));
  const live = new Set(ordered.map((g) => String(g.id)));
  const sections = ordered.map((g) => ({ key: String(g.id), g, name: g.name,
    items: items.filter((it) => String(getGid(it) || '') === String(g.id)) }));
  if (nested) {
    const depth = new Map(grpTree(groups).map((t) => [String(t.g.id), t.depth]));
    const byKey = new Map(sections.map((sec) => [sec.key, sec]));
    sections.forEach((sec) => {
      sec.depth = depth.get(sec.key) || 0;
      sec.parent = live.has(grpPid(sec.g)) ? grpPid(sec.g) : '';
      sec.total = sec.items.length;
    });
    // deepest first, so a total already holds its subfolders' when it's added up
    [...sections].sort((a, b) => b.depth - a.depth).forEach((sec) => {
      if (sec.parent) byKey.get(sec.parent).total += sec.total;
    });
  }
  const unfiled = items.filter((it) => !getGid(it) || !live.has(String(getGid(it))));
  if (unfiled.length || !sections.length) sections.push({ key: 'un', g: null, name: 'Unfiled', items: unfiled });
  return sections;
}

// a card page's section panel, a subfolder indented under its parent
function grpSecHtml(sec, headerHtml, bodyHtml) {
  const depth = sec && sec.depth ? Math.min(safeInt(sec.depth), GRP_MAX_DEPTH - 1) : 0;
  return `<div class="grp-sec${depth ? ' grp-sec-sub' : ''}"${depth ? ` style="margin-left:${depth * 24}px"` : ''}>${headerHtml}${bodyHtml}</div>`;
}

// ---- nested folders (My Inventory — Canda, #25: Deeds → Harvesters) ----------
// api/groups.php keeps parent_id (null = top level) and refuses more than
// GRP_MAX_DEPTH levels; pages that don't nest never set one.
const GRP_MAX_DEPTH = 3;
const grpPid = (g) => (g && g.parent_id ? String(g.parent_id) : '');
const grpCmp = (a, b) => (a.sort_order - b.sort_order) || String(a.name).localeCompare(String(b.name));

// depth-first: [{ g, depth }] (top level = 0). A folder whose parent is gone sits at the top.
function grpTree(groups) {
  const ids = new Set(groups.map((g) => String(g.id)));
  const kids = new Map();
  groups.forEach((g) => {
    const p = ids.has(grpPid(g)) ? grpPid(g) : '';
    if (!kids.has(p)) kids.set(p, []);
    kids.get(p).push(g);
  });
  const out = [], seen = new Set();
  const walk = (p, depth) => (kids.get(p) || []).sort(grpCmp).forEach((g) => {
    const k = String(g.id);
    if (seen.has(k)) return;
    seen.add(k);
    out.push({ g, depth });
    walk(k, depth + 1);
  });
  walk('', 0);
  groups.forEach((g) => { if (!seen.has(String(g.id))) out.push({ g, depth: 0 }); });   // a loop in bad data: still listed
  return out;
}
// a folder and everything inside it: Set of keys
function grpSubtree(groups, key) {
  const out = new Set([String(key)]);
  let grew = true;
  while (grew) {
    grew = false;
    groups.forEach((g) => { if (out.has(grpPid(g)) && !out.has(String(g.id))) { out.add(String(g.id)); grew = true; } });
  }
  return out;
}
// levels from the top (a top-level folder is 1) and levels in a subtree (no subfolders = 1)
function grpLevel(groups, key) {
  let d = 0;
  for (let g = groups.find((x) => String(x.id) === String(key)); g && d < 10; g = groups.find((x) => String(x.id) === grpPid(g))) d++;
  return d;
}
function grpHeight(groups, key) {
  const kids = groups.filter((g) => grpPid(g) === String(key));
  return 1 + (kids.length ? Math.max(...kids.map((g) => grpHeight(groups, g.id))) : 0);
}
// <option>s for a folder picker, indented by depth
function grpOptionsHtml(groups, selected = null) {
  return grpTree(groups).map(({ g, depth }) =>
    `<option value="${safeInt(g.id)}"${selected != null && safeInt(selected) === safeInt(g.id) ? ' selected' : ''}>${'\u00a0\u00a0\u00a0'.repeat(depth)}${depth ? '↳ ' : ''}${escapeHtml(g.name || 'Group')}</option>`).join('');
}

// ---- one nesting kit for every folder page (Ideas #65 "Subgroups everywhere") ----
// My Inventory defined the behavior; Stockpile, Harvesters, Factories and My
// Schematics share it. Stockpile's buckets pass their own persist functions.

// the header's nest info for a section from grpSections(…, true) (null = not a folder)
const grpNestInfo = (sec) => (sec && sec.g
  ? { depth: sec.depth || 0, total: sec.total, canSub: (sec.depth || 0) + 1 < GRP_MAX_DEPTH } : null);

// drop the sections tucked inside a folded folder (a folded folder hides all it holds)
function grpUnfolded(sections, collapsed) {
  const parent = new Map(sections.map((s) => [s.key, s.parent || '']));
  return sections.filter((s) => {
    for (let p = parent.get(s.key), n = 0; p && n < 10; p = parent.get(p), n++) if (collapsed.has(p)) return false;
    return true;
  });
}

// member test for a header's select-all: a folder's own items plus its subfolders' ('un' = Unfiled alone)
function grpMemberTest(groups, key, unfiledKey = 'un') {
  const keys = key === unfiledKey ? new Set([unfiledKey]) : grpSubtree(groups, key);
  return (gid) => keys.has(gid != null && String(gid) !== '0' && String(gid) !== '' ? String(gid) : unfiledKey);
}

// New folder (top level) or a header's New subgroup: added, its parent opened, renamed inline.
//   create(parentId|0) -> Promise<{ok, data:{id, name, sort_order, parent_id}}>  (default: groups API for kind)
async function grpNewFolder({ kind, groups, collapsed, parentKey, listSel, render, create, persistRename }) {
  const parent = parentKey ? safeInt(parentKey) : 0;
  const res = await (create ? create(parent)
    : grpApi({ action: 'create', kind, ...(parent ? { parent_id: parent, name: 'New subgroup' } : {}) }));
  if (!res || !res.ok || !res.data) { toast((res && res.error) || 'Could not create group — site update pending?', false); return null; }
  if (parent && !res.data.parent_id) toast('Subgroups need a site update — it was added as a top-level group', false);
  const g = { id: safeInt(res.data.id), name: res.data.name, sort_order: safeInt(res.data.sort_order), parent_id: res.data.parent_id ? safeInt(res.data.parent_id) : null };
  groups.push(g);
  if (parent) collapsed.delete(String(parent));
  render();
  grpBeginRename(listSel, String(g.id), g, render, persistRename);
  return g;
}

// drop a folder into another ('' = top level): checked, saved, then g.parent_id set.
//   persist(id, parentId|null) -> Promise<{ok}>  (default: groups API move)
async function grpNestMove(groups, collapsed, key, parentKey, persist) {
  const g = groups.find((x) => String(x.id) === String(key));
  if (!g || String(key) === String(parentKey)) return false;
  if (parentKey && grpSubtree(groups, key).has(String(parentKey))) { toast('A folder can’t go inside its own subfolder', false); return false; }
  if ((parentKey ? grpLevel(groups, parentKey) : 0) + grpHeight(groups, key) > GRP_MAX_DEPTH) {
    toast(`Folders go ${GRP_MAX_DEPTH} levels deep at most`, false);
    return false;
  }
  const pid = parentKey ? safeInt(parentKey) : null;
  const res = await (persist ? persist(safeInt(key), pid) : grpApi({ action: 'move', id: safeInt(key), parent_id: pid }));
  if (!res || !res.ok) { toast((res && res.error) || 'Could not move the folder — site update pending?', false); return false; }
  g.parent_id = pid;
  if (parentKey) collapsed.delete(String(parentKey));
  return true;
}

// a removed folder, locally: its subfolders and items move up to its parent
// (top level: items unfiled). Returns the groups that are left.
function grpDropFolder(groups, gid, items, field = 'group_id') {
  const g = groups.find((x) => safeInt(x.id) === safeInt(gid));
  const up = g && g.parent_id ? safeInt(g.parent_id) : null;
  const left = groups.filter((x) => safeInt(x.id) !== safeInt(gid));
  left.forEach((x) => { if (safeInt(x.parent_id) === safeInt(gid)) x.parent_id = up; });
  items.forEach((it) => { if (it[field] != null && safeInt(it[field]) === safeInt(gid)) it[field] = up; });
  return left;
}

// Relative "time ago" from a unix timestamp or "YYYY-MM-DD HH:MM:SS" string.
function fmtAgo(dt) {
  if (!dt) return '';
  const d = parseAnyDate(dt);
  if (!d) return String(dt);
  const s = Math.floor((Date.now() - d.getTime()) / 1000);
  if (s < 60) return 'just now';
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const days = Math.floor(h / 24);
  if (days === 1) return 'yesterday';
  if (days < 30) return `${days}d ago`;
  const mo = Math.floor(days / 30);
  if (mo < 12) return `${mo}mo ago`;
  return `${Math.floor(mo / 12)}y ago`;
}

// Sortable-header helper: renders <th> labels with an arrow on the active column.
function sortableHeaderHtml(columns, sortField, sortOrder, leadingHtml = '') {
  return leadingHtml + columns.map(([label, field, cls, tip]) => {
    const arrow = field === sortField ? (sortOrder === 'ASC' ? ' ▲' : ' ▼') : '';
    const icon = tip ? ` <i class="fa-solid fa-circle-info info-tip"></i>` : '';
    return `<th class="${cls || ''}" data-sort="${field}"${tip ? ` title="${escapeHtml(tip)}"` : ''}>${label}${icon}${arrow}</th>`;
  }).join('');
}
