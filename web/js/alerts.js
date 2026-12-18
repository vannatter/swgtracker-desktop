/* Spawn Alerts page — rules are stored and evaluated server-side (api/alerts.php);
   this page edits them, shows the hits feed, and polls for fresh hits to raise
   native desktop notifications. */

const AL_STATS = ['oq', 'cr', 'cd', 'dr', 'hr', 'ma', 'sr', 'ut', 'fl', 'pe'];

const alState = {
  rules: [],
  hits: [],
  announcements: [],      // the global community feed (shown to everyone)
  editingId: null,
  schematic: null,        // {id, name} picked in the editor
  formulas: [],           // formulas of the picked schematic
  classCode: '',          // combo selection ('' = any)
  classNodes: [],         // [{code, desc, depth}] incl. exact types
  lastHitId: safeInt(localStorage.getItem('al-last-hit')),
};

// ---- Class combobox (type-to-filter over the full tree incl. exact types) ----

// rankings are off on this server (Top Spawns switched off): no rank conditions or top-spawn feed
function alRankOff() { return typeof srvPageOn === 'function' && !srvPageOn('topspawns'); }

function alSetClass(code) {
  alState.classCode = code || '';
  $('#al-class-current').textContent = code ? (categoryNameByCode.get(code) || code) : 'Any class';
}

function alRenderClassOpts(query = '') {
  const q = query.trim().toLowerCase();
  const rows = q
    ? alState.classNodes.filter((n) => n.desc.toLowerCase().includes(q)).slice(0, 200)
    : alState.classNodes;
  $('#al-class-opts').innerHTML =
    `<div class="mysd-opt al-class-opt" data-code="">Any class</div>` +
    rows.map((n) =>
      `<div class="mysd-opt al-class-opt" data-code="${escapeHtml(n.code)}">${q ? '' : '&nbsp; '.repeat(n.depth)}${escapeHtml(n.desc)}</div>`
    ).join('') + (q && !rows.length ? '<div class="mysd-opt-none">No classes match.</div>' : '');
}

function alCloseClassMenu() {
  $('.al-class-menu').hidden = true;
}

// ---- Rendering ----

function alRuleSentence(r) {
  const bits = [];
  if (r.class_code) bits.push(categoryNameByCode.get(r.class_code) || r.class_code);
  const stats = r.stats_json ? JSON.parse(r.stats_json) : {};
  const statBits = Object.entries(stats).map(([s, v]) => `${s.toUpperCase()} ≥ ${v}`);
  if (statBits.length) bits.push(statBits.join(', '));
  if (r.schematic_id && (r.rank_max || r.quality_min)) {
    const sBits = [];
    if (r.rank_max) sBits.push(`top ${r.rank_max} all-time`);
    if (r.quality_min) sBits.push(`quality ≥ ${r.quality_min}`);
    bits.push(`${sBits.join(' or ')} for ${r.schematic_name || `schematic #${r.schematic_id}`}`);
  }
  return bits.join(' · ') || 'any spawn';
}

// Tint the stat inputs that the checked formulas actually weight (OQ=50% SR=50%
// highlights OQ + SR), so it's obvious which minimums interact with the formula math.
function alHighlightFormulaStats() {
  const active = new Set();
  document.querySelectorAll('#al-formulas [data-fid]:checked').forEach((box) => {
    const f = alState.formulas.find((x) => String(x.formulaId) === box.dataset.fid);
    for (const m of String(f?.formulaDescription || '').matchAll(/([A-Z]{2})=\d+%?/g)) {
      active.add(m[1].toLowerCase());
    }
  });
  document.querySelectorAll('#al-stats [data-alstat]').forEach((inp) => {
    inp.closest('.al-stat').classList.toggle('hl', active.has(inp.dataset.alstat));
  });
}

function renderAlertRules() {
  const wrap = $('#al-rules');
  // feed subscriptions are managed by the Community feeds card, not rule cards
  const rules = alState.rules.filter((r) => !r.feed);
  wrap.innerHTML = rules.map((r) => `
    <div class="al-rule ${String(r.enabled) === '1' ? '' : 'al-off'}" data-rid="${r.id}">
      <div class="form-check form-switch al-rule-toggle" title="Enable / disable">
        <input class="form-check-input" type="checkbox" data-toggle="${r.id}" ${String(r.enabled) === '1' ? 'checked' : ''}>
      </div>
      <div class="al-rule-main">
        <span class="al-rule-name">${escapeHtml(r.name || `Rule #${r.id}`)}</span>
        <span class="al-rule-desc">${escapeHtml(alRuleSentence(r))}</span>
      </div>
      ${String(r.notify_email) === '1' ? '<i class="fa-solid fa-envelope al-rule-mail" title="Emails on match"></i>' : ''}
      <button class="btn btn-icon al-rule-btn" data-edit="${r.id}" title="Edit"><i class="fa-solid fa-pen"></i></button>
      <button class="btn btn-icon al-rule-btn" data-del="${r.id}" title="Delete"><i class="fa-solid fa-trash-can"></i></button>
    </div>`).join('');
  const empty = $('#al-rules-empty');
  empty.hidden = !!rules.length;
  empty.innerHTML = 'No alert rules yet — <b>New Rule</b> to watch for spawns by class, stats, or schematic rank.';
}

// ---- Tabs (My Rules / Matches / Community) ----

function alShowTab(key) {
  localStorage.setItem('al-tab', key);
  document.querySelectorAll('.al-tabs .scd-tab').forEach((t) => t.classList.toggle('active', t.dataset.altab === key));
  ['rules', 'matches', 'community'].forEach((k) => { $(`#al-pane-${k}`).hidden = k !== key; });
  $('#al-seen-wrap').hidden = key !== 'matches';
  if (key === 'community') alMarkAnnSeen(); // opening the tab clears its badge
}

function alMarkAnnSeen() {
  const maxId = Math.max(0, ...(alState.announcements || []).map((a) => safeInt(a.id)));
  if (maxId) localStorage.setItem('al-ann-last', String(maxId));
  $('#al-tab-annnew').hidden = true;
}

// ---- Community feeds (subscriptions ride alert_rules as feed rows) ----

const alFeedRule = (kind) => alState.rules.find((r) => r.feed === kind);

function renderAlCommunity() {
  // the card only appears once the server supports feeds (its GET response
  // carries `announcements` after the update; undefined before)
  const supported = Array.isArray(alState.announcements);
  $('#al-community').hidden = !supported;
  $('#al-tab-community-btn').hidden = !supported;
  if (!supported) return;
  const hot = alFeedRule('hot');
  const top = alFeedRule('top');
  $('#al-feed-hot').checked = !!(hot && String(hot.enabled) === '1');
  // the select holds preset floors — snap a stored value to the nearest at or below
  const q = hot ? safeInt(hot.quality_min) : 0;
  $('#al-feed-hot-min').value = String([990, 975, 950, 925].find((o) => o <= q) || '');
  $('#al-feed-hot-email').checked = !!(hot && String(hot.notify_email) === '1');
  $('#al-feed-top-row').hidden = alRankOff();
  $('#al-feed-top').checked = !!(top && String(top.enabled) === '1');
  $('#al-feed-top-rank').value = top && safeInt(top.rank_max) ? String(top.rank_max) : '';
  $('#al-feed-top-email').checked = !!(top && String(top.notify_email) === '1');
}

async function alSaveFeed(kind) {
  const rule = alFeedRule(kind);
  const body = kind === 'hot'
    ? { feed: 'hot', name: 'Hot spawns', enabled: $('#al-feed-hot').checked,
        notify_email: $('#al-feed-hot-email').checked,
        quality_min: safeInt($('#al-feed-hot-min').value) || 0 }
    : { feed: 'top', name: 'Top-ranked spawns', enabled: $('#al-feed-top').checked,
        notify_email: $('#al-feed-top-email').checked,
        rank_max: safeInt($('#al-feed-top-rank').value) || 0 };
  if (rule) body.id = rule.id;
  let res;
  try { res = await apiFetch('POST', 'api/alerts.php', { data: { rule: body } }); }
  catch (e) { res = { ok: false, error: String(e) }; }
  if (!res.ok) {
    toast(res.error || 'Saving the feed subscription failed — site update pending?', false);
  } else {
    toast(body.enabled ? 'Subscribed — announcements land in your matches' : 'Community feed saved');
  }
  loadAlerts(); // re-sync the card either way
}

// Announcement rows — shared with the Home page's Announcements section. The
// Type column shows WHAT spawned, not just its name (Philosophy/Eponine); an
// older server that doesn't send type_name just leaves the cell blank.
function alAnnounceRowsHtml(list) {
  return list.map((a) => `
    <tr>
      <td class="col-text ac-when">${fmtAgoTip(safeInt(a.created))}</td>
      <td class="col-name res-name ac-res" data-res="${escapeHtml(a.resource_name)}">${escapeHtml(a.resource_name)}</td>
      <td class="col-text res-type ac-sub">${a.type_name ? escapeHtml(a.type_name) : '<span class="stat_off">—</span>'}</td>
      <td class="col-text ac-what">${annWhatHtml(a.detail, a.kind)}</td>
    </tr>`).join('');
}

function renderAlAnnouncements() {
  const list = alState.announcements || [];
  const supported = Array.isArray(alState.announcements);
  $('#al-announce-head').hidden = !supported;
  $('#al-announce-wrap').hidden = !supported;
  if (!supported) return;
  $('#al-announcements').innerHTML = alAnnounceRowsHtml(list);
  $('#al-announce-empty').hidden = !!list.length;
  // tab badge: announcements newer than the last time the tab was opened
  if (!$('#al-pane-community').hidden) {
    alMarkAnnSeen();
  } else {
    const last = safeInt(localStorage.getItem('al-ann-last'));
    const fresh = list.filter((a) => safeInt(a.id) > last).length;
    const badge = $('#al-tab-annnew');
    badge.hidden = !fresh;
    badge.textContent = String(fresh);
  }
}

// My Alerts' Type column (Devi): the site sends type_name with each hit; where it doesn't
// (an older site), look the resource up once — a resource's type never changes, so the
// answer is cached on this computer for good
const AL_TYPE_KEY = 'al-res-types';
let alTypeBusy = false;
function alTypeCache() {
  try { return JSON.parse(localStorage.getItem(AL_TYPE_KEY) || '{}') || {}; } catch (_) { return {}; }
}
function alApplyTypeCache() {
  const cache = alTypeCache();
  alState.hits.forEach((h) => { if (!h.type_name) h.type_name = cache[String(h.resource_name || '').toLowerCase()] || ''; });
}
async function alFillTypes() {
  if (alTypeBusy) return;
  const cache = alTypeCache();
  const names = [...new Set(alState.hits.filter((h) => !h.type_name && h.resource_name).map((h) => String(h.resource_name)))].slice(0, 100);
  if (!names.length) return;
  alTypeBusy = true;
  try {
    // a few at a time — big bursts of js_api calls drop responses in WKWebView
    for (let i = 0; i < names.length; i += 4) {
      await Promise.all(names.slice(i, i + 4).map(async (name) => {
        try {
          const res = await api().search_resources({ search: name, status: 'all', page: 1 });
          const hit = ((res.ok && res.data && res.data.results) || []).find((r) => String(r.name).toLowerCase() === name.toLowerCase());
          if (hit && hit.type_name) cache[name.toLowerCase()] = hit.type_name;
        } catch (_) { /* stays blank */ }
      }));
    }
    const keys = Object.keys(cache);
    if (keys.length > 2000) keys.slice(0, keys.length - 2000).forEach((k) => delete cache[k]);
    try { localStorage.setItem(AL_TYPE_KEY, JSON.stringify(cache)); } catch (_) { /* lookups just repeat */ }
  } finally { alTypeBusy = false; }
  alState.hits.forEach((h) => { if (!h.type_name) h.type_name = cache[String(h.resource_name || '').toLowerCase()] || ''; });
  renderAlertFeed(true);
}

function renderAlertFeed(typesDone = false) {
  alApplyTypeCache();
  if (!typesDone && alState.hits.some((h) => !h.type_name)) alFillTypes();
  const rows = alState.hits.map((h) => `
    <tr class="${String(h.seen) === '1' ? '' : 'al-unseen'}">
      <td class="col-text ac-when">${fmtAgoTip(h.created)}${String(h.is_backfill) === '1' ? ' <span class="scd-age">(backfill)</span>' : ''}</td>
      <td class="col-name res-name ac-res" data-res="${escapeHtml(h.resource_name)}">${escapeHtml(h.resource_name)}</td>
      <td class="col-text res-type ac-type">${escapeHtml(h.type_name || '')}</td>
      <td class="col-text ac-what">${annWhatHtml(h.detail)}</td>
      <td class="col-text res-type ac-sub">${escapeHtml(h.rule_name || '')}</td>
    </tr>`).join('');
  $('#al-feed').innerHTML = rows;
  const empty = $('#al-feed-empty');
  empty.hidden = !!alState.hits.length;
  empty.textContent = 'No matches yet — they land here (and as notifications) as spawns come in.';
  const unseen = alState.hits.filter((h) => String(h.seen) !== '1').length;
  const badge = $('#al-unseen');
  badge.hidden = unseen === 0;
  badge.textContent = `${unseen} new`;
  const tabBadge = $('#al-tab-unseen');
  tabBadge.hidden = unseen === 0;
  tabBadge.textContent = String(unseen);
}

async function loadAlerts() {
  let res;
  try { res = await api().get_alerts({}); }
  catch (e) { res = { ok: false, error: String(e) }; }
  if (!res.ok || !res.data) {
    $('#al-rules-empty').textContent = String(res.error || '').includes('404')
      ? 'Spawn alerts need the server update — deploy api/alerts.php + includes/alert_engine.php, run admin/alerts_schema.sql, and add the cron_alerts.php crontab entry. Then refresh here.'
      : `Error: ${res.error || 'failed to load alerts'}`;
    $('#al-rules-empty').hidden = false;
    checkAuthError(res.error);
    return;
  }
  alState.rules = res.data.rules || [];
  alState.hits = res.data.hits || [];
  alState.announcements = res.data.announcements; // undefined = server predates feeds
  if (alState.hits.length) {
    alState.lastHitId = Math.max(alState.lastHitId, ...alState.hits.map((h) => safeInt(h.id)));
    localStorage.setItem('al-last-hit', alState.lastHitId);
  }
  renderAlertRules();
  renderAlertFeed();
  renderAlCommunity();
  renderAlAnnouncements();
  if (typeof rwLoad === 'function') rwLoad();
}

// ---- Editor ----

function alOpenEditor(rule = null) {
  alState.editingId = rule ? safeInt(rule.id) : null;
  alState.schematic = rule && rule.schematic_id
    ? { id: safeInt(rule.schematic_id), name: rule.schematic_name || `#${rule.schematic_id}` } : null;
  alState.formulas = [];
  alState.formulaCsv = rule ? (rule.formula_ids || '') : '';

  $('#al-editor-title').textContent = rule ? `Edit ${rule.name || `Rule #${rule.id}`}` : 'New Alert Rule';
  $('#al-name').value = rule ? (rule.name || '') : '';
  alSetClass(rule ? (rule.class_code || '') : '');
  alCloseClassMenu();
  $('#al-email').checked = rule ? String(rule.notify_email) === '1' : false;
  $('#al-rank-cond').hidden = $('#al-rank-sep').hidden = alRankOff();
  $('#al-rank').value = rule ? (rule.rank_max || '') : (alRankOff() ? '' : 3);
  $('#al-quality').value = rule && rule.quality_min ? rule.quality_min : '';

  const stats = rule && rule.stats_json ? JSON.parse(rule.stats_json) : {};
  $('#al-stats').innerHTML = AL_STATS.map((s) => `
    <label class="al-stat"><span>${s.toUpperCase()}</span>
      <input type="number" class="form-control filter-input" data-alstat="${s}" min="1" max="1000"
             value="${stats[s] || ''}" placeholder="—"></label>`).join('');

  $('#al-schem-search').value = '';
  $('#al-schem-cat').value = '';
  alRefreshSchematicList();
  alRenderFormulas();
  $('#al-editor-status').textContent = '';
  $('#al-modal').hidden = false;
  $('#al-name').focus();
}

// ---- Schematic chooser (browse, don't type): pinned first, then the filtered list ----

let alListSeq = 0;
async function alRefreshSchematicList() {
  const seq = ++alListSeq;
  const search = $('#al-schem-search').value.trim();
  const category = $('#al-schem-cat').value;
  const list = $('#al-schem-list');
  list.innerHTML = '<div class="mysd-opt-none">Loading…</div>';

  // pinned schematics lead when browsing unfiltered — they're what people track
  let pinnedRows = [];
  if (!search && !category) {
    try {
      const [pinRes, nameRes] = [await api().get_pinned_schematics(), null];
      const ids = (pinRes.ok && pinRes.data) || [];
      if (ids.length) {
        const names = await api().get_schematic_names(ids);
        if (names.ok && names.data) {
          pinnedRows = ids.filter((id) => names.data[String(id)])
            .map((id) => ({ id, ...names.data[String(id)], pinned: true }));
        }
      }
    } catch (_) { /* mirror empty — fine */ }
  }

  let rows = [];
  try {
    const res = await api().search_schematics({ search, category, page: 1 });
    rows = (res.ok && res.data && (res.data.results || [])) || [];
  } catch (_) { /* offline mirror answers via bridge fallback */ }
  if (seq !== alListSeq) return; // a newer filter superseded this fetch

  const pinnedIds = new Set(pinnedRows.map((p) => String(p.id)));
  const items = [
    ...pinnedRows,
    ...rows.filter((s) => !pinnedIds.has(String(s.id))).slice(0, 60),
  ];
  const sel = alState.schematic ? String(alState.schematic.id) : '';
  list.innerHTML = `
    <div class="al-schem-row ${sel ? '' : 'sel'}" data-sid="" data-sname="">
      <span class="al-schem-none">No schematic — class/stat rule only</span>
    </div>` + items.map((s) => `
    <div class="al-schem-row ${String(s.id) === sel ? 'sel' : ''}" data-sid="${escapeHtml(String(s.id))}"
         data-sname="${escapeHtml(s.name || '')}">
      ${s.pinned ? '<i class="fa-solid fa-thumbtack al-schem-star" title="Pinned"></i>' : '<span class="al-schem-star"></span>'}
      <span class="al-schem-name">${escapeHtml(s.name || '')}</span>
      <span class="al-schem-prof">${escapeHtml(s.parent || '')}</span>
    </div>`).join('');
  if (!items.length) {
    list.innerHTML += '<div class="mysd-opt-none">No schematics match.</div>';
  }
  // keep the selection visible even when it isn't in the current filter page
  if (sel && !items.some((s) => String(s.id) === sel)) {
    list.insertAdjacentHTML('afterbegin', `
      <div class="al-schem-row sel" data-sid="${escapeHtml(sel)}" data-sname="${escapeHtml(alState.schematic.name)}">
        <span class="al-schem-star"></span>
        <span class="al-schem-name">${escapeHtml(alState.schematic.name)}</span>
        <span class="al-schem-prof">selected</span>
      </div>`);
  }
}

function alRenderFormulas() {
  const s = alState.schematic;
  $('#al-formulas').innerHTML = '';
  $('#al-schem-conds').hidden = !s; // rank/quality only mean something with a schematic
  if (!s) { alHighlightFormulaStats(); return; }
  api().get_schematic(String(s.id)).then((res) => {
    if (!alState.schematic || String(alState.schematic.id) !== String(s.id)) return;
    const det = res.ok && res.data ? (res.data.schematic || res.data) : null;
    alState.formulas = (det?.formula || []).filter((f) => f.active !== false);
    const checked = new Set(alState.formulaCsv.split(',').map((x) => x.trim()).filter(Boolean));
    $('#al-formulas').innerHTML = alState.formulas.map((f) => `
      <label class="sp-formula">
        <input type="checkbox" data-fid="${escapeHtml(String(f.formulaId))}"
               ${!checked.size || checked.has(String(f.formulaId)) ? 'checked' : ''}>
        <span class="sp-formula-box"><i class="fa-solid fa-check"></i></span>
        <span>${escapeHtml(f.formulaDescription || '')}</span>
      </label>`).join('');
    alHighlightFormulaStats();
  }).catch(() => {});
}

async function alSaveRule() {
  const stats = {};
  document.querySelectorAll('#al-stats [data-alstat]').forEach((inp) => {
    const v = safeInt(inp.value);
    if (v > 0) stats[inp.dataset.alstat] = v;
  });
  const fids = [...document.querySelectorAll('#al-formulas [data-fid]')];
  const picked = fids.filter((x) => x.checked).map((x) => x.dataset.fid);
  const rule = {
    id: alState.editingId || undefined,
    name: $('#al-name').value.trim(),
    class_code: alState.classCode,
    stats,
    schematic_id: alState.schematic ? alState.schematic.id : 0,
    // all boxes checked = '' so newly added formulas are included automatically
    formula_ids: alState.schematic && picked.length && picked.length < fids.length ? picked.join(',') : '',
    rank_max: alState.schematic && !alRankOff() ? safeInt($('#al-rank').value) : 0,
    quality_min: alState.schematic ? safeInt($('#al-quality').value) : 0,
    notify_email: $('#al-email').checked,
    enabled: true,
  };
  if (!rule.class_code && !Object.keys(stats).length && !rule.schematic_id) {
    $('#al-editor-status').textContent = 'Set at least a class, one stat minimum, or a schematic.';
    return;
  }
  if (rule.schematic_id && !rule.rank_max && !rule.quality_min) {
    $('#al-editor-status').textContent = alRankOff() ? 'With a schematic picked, set a quality threshold.' : 'With a schematic picked, set a rank (top N) and/or a quality threshold.';
    return;
  }
  $('#al-save').disabled = true;
  let res;
  try { res = await api().save_alert(rule); }
  catch (e) { res = { ok: false, error: String(e) }; }
  $('#al-save').disabled = false;
  if (!res.ok) {
    $('#al-editor-status').textContent = res.error || 'Save failed';
    return;
  }
  const nBack = (res.data.backfill || []).length;
  toast(res.data.backfill_deferred
    ? 'Rule saved — checking current spawns in the background, matches appear in a moment'
    : `Rule saved${nBack ? ` — ${nBack} current spawn${nBack > 1 ? 's' : ''} already match` : ''}`);
  $('#al-modal').hidden = true;
  loadAlerts();
}

// ---- Notification polling (runs app-wide, started from boot) ----

let alPollTimer = null;

// ---- app-wide nag bar: unseen matches were buried inside the Spawn Alerts
// tabs — nobody saw them. Any unseen hit newer than the last dismissal shows
// a banner at the top of EVERY page; clicking it opens the list, × hides it
// until something new lands, and marking alerts seen clears it naturally.
function alUpdateNagBar(unseen, hits) {
  // surface the count EVERYWHERE it belongs: sidebar pill + bell inbox + nag bar
  alState.unseenCount = unseen;
  const pill = $('#nav-alerts-pill');
  if (pill) {
    pill.hidden = unseen <= 0;
    pill.textContent = unseen;
  }
  if (typeof renderBroadcastUI === 'function') renderBroadcastUI(); // bell badge rolls it in
  const bar = $('#ann-nagbar');
  if (!bar) return;
  const unseenHits = (hits || []).filter((h) => String(h.seen) !== '1' && String(h.is_backfill) !== '1');
  const maxUnseen = unseenHits.length ? Math.max(...unseenHits.map((h) => safeInt(h.id))) : 0;
  const dismissed = safeInt(localStorage.getItem('ann-nag-dismissed'));
  const show = unseen > 0 && maxUnseen > dismissed;
  bar.hidden = !show;
  if (show) {
    const names = [...new Set(unseenHits.slice(0, 3).map((h) => h.resource_name))].filter(Boolean);
    $('#ann-nagtext').textContent = `${unseen} spawn alert match${unseen === 1 ? '' : 'es'} you haven't seen`
      + (names.length ? ` — ${names.join(', ')}${unseen > names.length ? '…' : ''}` : '');
    bar.dataset.maxid = String(maxUnseen);
  }
}

async function alertsPoll() {
  // hidden/minimized: the shell's alert poller (src/core/alert_poller.py) still raises
  // the desktop notices; this poll only paints the app — it catches up on return
  if (document.hidden) { alState.pollMissed = true; return; }
  let res;
  try {
    // boot: Home just read the full alerts.php (shared.js apiGetShared). Its newest-100
    // hits cut to id > watermark are exactly what a since_id read returns — reuse it
    const since = alState.lastHitId;
    const peek = apiSharePeek('api/alerts.php', null, 60 * 1000);
    const full = peek ? await peek : null;
    res = full && full.ok && full.data
      ? { ok: true, data: { ...full.data, hits: (full.data.hits || []).filter((h) => !since || safeInt(h.id) > since) } }
      : await api().get_alerts({ since_id: since });
  }
  catch (_) { return; }
  if (!res.ok || !res.data) return;
  const hits = res.data.hits || [];
  alUpdateNagBar(safeInt(res.data.unseen), hits);
  const fresh = hits.filter((h) => safeInt(h.id) > alState.lastHitId
    && String(h.is_backfill) !== '1' && String(h.seen) !== '1');
  if (hits.length) {
    const maxId = Math.max(...hits.map((h) => safeInt(h.id)));
    if (alState.lastHitId === 0) { // first ever poll: set watermark, don't replay history
      alState.lastHitId = maxId;
      localStorage.setItem('al-last-hit', maxId);
      return;
    }
    alState.lastHitId = Math.max(alState.lastHitId, maxId);
    localStorage.setItem('al-last-hit', alState.lastHitId);
  }
  if (!fresh.length) return;
  // No api().notify here (perf 2026-12-13: every hit was noticed twice). The shell's
  // src/core/alert_poller.py owns desktop notices — it fires one for every new
  // non-backfill hit, whatever the feed. This poll only updates the app (toast, nag
  // bar, list). The per-feed wording (Despawned / Upgrade spawned / Despawning soon)
  // could move into alert_poller.py with a future shell release.
  toast(`${fresh.length} spawn alert${fresh.length > 1 ? 's' : ''} — see Spawn Alerts`);
  if (loadedPages.has('alerts')) loadAlerts();
}

async function startAlertPolling() {
  let minutes = 5;
  try {
    const res = await api().get_config();
    if (res.ok && res.data) minutes = Math.max(1, Math.round((res.data.alert_poll_interval || 300) / 60));
  } catch (_) { /* default */ }
  clearInterval(alPollTimer);
  alPollTimer = setInterval(alertsPoll, minutes * 60000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && alState.pollMissed) { alState.pollMissed = false; alertsPoll(); }
  });
  setTimeout(alertsPoll, 8000); // watermark/first check shortly after boot
}

// ---- Init ----

function initAlerts() {
  // app-wide unseen-matches nag bar: click = go to the list; × = hide until new ones land
  $('#ann-nagbar').addEventListener('click', (e) => {
    const bar = $('#ann-nagbar');
    if (e.target.closest('#ann-naghide')) {
      localStorage.setItem('ann-nag-dismissed', bar.dataset.maxid || '0');
      bar.hidden = true;
      return;
    }
    showPage('alerts');
    alShowTab('matches');
    bar.hidden = true; // the visit makes them seen-adjacent; the next poll re-judges
  });
  fetchCategoryNodes(true).then((nodes) => { // true: down to exact types
    if (nodes) alState.classNodes = nodes;
    if (loadedPages.has('alerts')) renderAlertRules(); // class names now resolvable
  });

  // class combobox: open, filter as you type, Enter picks the first match
  $('#al-class-btn').addEventListener('click', () => {
    const menu = $('.al-class-menu');
    menu.hidden = !menu.hidden;
    if (!menu.hidden) {
      $('#al-class-filter').value = '';
      alRenderClassOpts();
      $('#al-class-filter').focus();
    }
  });
  $('#al-class-filter').addEventListener('input', () => alRenderClassOpts($('#al-class-filter').value));
  $('#al-class-filter').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const first = document.querySelector('#al-class-opts [data-code]:not([data-code=""])')
        || document.querySelector('#al-class-opts [data-code]');
      if (first) { alSetClass(first.dataset.code); alCloseClassMenu(); }
    } else if (e.key === 'Escape') {
      alCloseClassMenu();
    }
  });
  $('#al-class-opts').addEventListener('click', (e) => {
    const opt = e.target.closest('[data-code]');
    if (!opt) return;
    alSetClass(opt.dataset.code);
    alCloseClassMenu();
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#al-class-combo')) alCloseClassMenu();
  });

  // profession filter options for the schematic chooser
  getCategories().then((res) => { // one shared copy per session (shared.js)
    const cats = (res.ok && res.data && (res.data.schematic_categories || [])) || [];
    const parents = [...new Set(cats.map((c) => c.parent).filter(Boolean))].sort();
    $('#al-schem-cat').innerHTML = '<option value="">All professions</option>'
      + parents.map((p) => `<option value="${escapeHtml(p)}">${escapeHtml(p)}</option>`).join('');
  }).catch(() => {});

  $('#al-new').addEventListener('click', () => alOpenEditor());
  $('#al-formulas').addEventListener('change', () => alHighlightFormulaStats());
  $('#al-cancel').addEventListener('click', () => { $('#al-modal').hidden = true; });
  $('#al-save').addEventListener('click', alSaveRule);
  $('[data-refresh="alerts"]').addEventListener('click', () => loadAlerts());

  $('#al-seen').addEventListener('click', async () => {
    try { await api().mark_alerts_seen('all'); } catch (_) { /* reload shows truth */ }
    alUpdateNagBar(0, []); // pill, bell, and nag bar clear instantly, not at the next poll
    loadAlerts();
  });

  // schematic chooser: filter bar + click-to-select list
  let schemTimer = null;
  $('#al-schem-search').addEventListener('input', () => {
    clearTimeout(schemTimer);
    schemTimer = setTimeout(alRefreshSchematicList, 250);
  });
  $('#al-schem-cat').addEventListener('change', () => alRefreshSchematicList());
  $('#al-schem-list').addEventListener('click', (e) => {
    const row = e.target.closest('.al-schem-row');
    if (!row) return;
    alState.schematic = row.dataset.sid
      ? { id: safeInt(row.dataset.sid), name: row.dataset.sname } : null;
    alState.formulaCsv = '';
    document.querySelectorAll('#al-schem-list .al-schem-row').forEach((r) =>
      r.classList.toggle('sel', r === row));
    alRenderFormulas();
  });

  // rule list actions
  $('#al-rules').addEventListener('click', async (e) => {
    const toggle = e.target.closest('[data-toggle]');
    if (toggle) {
      const rule = alState.rules.find((r) => String(r.id) === toggle.dataset.toggle);
      if (rule) {
        try {
          await api().save_alert({ id: safeInt(rule.id), name: rule.name, class_code: rule.class_code,
            stats: rule.stats_json ? JSON.parse(rule.stats_json) : {},
            schematic_id: safeInt(rule.schematic_id), formula_ids: rule.formula_ids || '',
            rank_max: safeInt(rule.rank_max), quality_min: safeInt(rule.quality_min),
            notify_email: String(rule.notify_email) === '1',
            enabled: toggle.checked });
        } catch (_) { /* reload shows truth */ }
        loadAlerts();
      }
      return;
    }
    const edit = e.target.closest('[data-edit]');
    if (edit) {
      const rule = alState.rules.find((r) => String(r.id) === edit.dataset.edit);
      if (rule) alOpenEditor(rule);
      return;
    }
    const del = e.target.closest('[data-del]');
    if (del) {
      if (!confirmArmLabeled(del, 'Confirm?')) return;
      try { await api().delete_alert(safeInt(del.dataset.del)); } catch (_) { /* reload shows truth */ }
      loadAlerts();
    }
  });

  // feed rows open the resource page
  $('#al-feed').addEventListener('click', (e) => {
    const cell = e.target.closest('[data-res]');
    if (cell) openResourcePage(cell.dataset.res);
  });
  $('#al-announcements').addEventListener('click', (e) => {
    const cell = e.target.closest('[data-res]');
    if (cell) openResourcePage(cell.dataset.res);
  });

  // tabs — restore the last one used
  document.querySelector('.al-tabs').addEventListener('click', (e) => {
    const t = e.target.closest('[data-altab]');
    if (t) alShowTab(t.dataset.altab);
  });
  alShowTab(localStorage.getItem('al-tab') || 'rules');

  // community feed subscriptions — every control saves on change
  ['#al-feed-hot', '#al-feed-hot-min', '#al-feed-hot-email'].forEach((sel) => {
    $(sel).addEventListener('change', () => alSaveFeed('hot'));
  });
  ['#al-feed-top', '#al-feed-top-rank', '#al-feed-top-email'].forEach((sel) => {
    $(sel).addEventListener('change', () => alSaveFeed('top'));
  });

  startAlertPolling();
}
