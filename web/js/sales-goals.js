/* Sales goals (Ideas #36) — a weekly and/or monthly credit target and how this
   week / month is doing against it.
   api/sales.php?action=goals (includes/sales_goals.php on the site): GET the
   goals with progress, POST { period, amount } to set one (0 clears it). Goals
   live on the account, so the website and every device see the same ones.
   Shows in two places:
   - My Sales: a strip above the summary cards (one row per goal), and a
     Goals button in the header that opens the dialog
   - Home: a "Sales goal" widget (This week / This month) you can add from
     Customize, or straight from the goal dialog's "Show on Home"
   Weeks run Monday → Monday and months the 1st → the 1st, in server time like
   the rest of the sales pages. */

const SG_PERIODS = [['week', 'Weekly goal', 'This week'], ['month', 'Monthly goal', 'This month']];
const SG_TTL = 60 * 1000;   // the strip re-reads at most once a minute on page/filter changes
const sgState = { data: null, at: 0, pending: null };

async function sgFetch(force = false) {
  if (!force && sgState.data && Date.now() - sgState.at < SG_TTL) return { ok: true, data: sgState.data };
  if (sgState.pending) return sgState.pending;
  sgState.pending = apiFetch('GET', 'api/sales.php', { params: { action: 'goals' } }).then((r) => {
    if (r && r.ok && r.data && r.data.goals) { sgState.data = r.data; sgState.at = Date.now(); }
    return r;
  }).finally(() => { sgState.pending = null; });
  return sgState.pending;
}

// "4 days left" / "5 hours left" until the period ends
function sgLeftText(end) {
  const s = Math.max(0, safeInt(end) - Math.floor(Date.now() / 1000));
  if (s >= 2 * 86400) return `${Math.floor(s / 86400)} days left`;
  if (s >= 3600) return `${Math.floor(s / 3600)} hour${Math.floor(s / 3600) === 1 ? '' : 's'} left`;
  return 'ends within the hour';
}

// where a goal stands: { pct, hit, onPace, line } — "on pace" = the straight-line
// projection reaches the goal (the server waits for 5% of the period before projecting)
function sgStatus(g) {
  const amount = safeInt(g.amount), so = safeInt(g.so_far);
  const pct = amount > 0 ? Math.min(100, Math.floor(so / amount * 100)) : 0;
  const hit = amount > 0 && so >= amount;
  const proj = g.projected == null ? null : safeInt(g.projected);
  const onPace = hit || (proj != null && proj >= amount);
  let line;
  if (hit) line = so > amount ? `Goal hit — ${fmtShort(so - amount)} over` : 'Goal hit';
  else if (proj == null) line = `${fmtShort(amount - so)} to go`;
  else line = `${fmtShort(amount - so)} to go · on pace for ${fmtShort(proj)}`;
  return { pct, hit, onPace, proj, line };
}

// progress bar with a tick where you'd be at an even pace
function sgBarHtml(g, st) {
  const tick = Math.round(Math.max(0, Math.min(1, Number(g.elapsed) || 0)) * 1000) / 10;
  return `<span class="sg-bar${st.hit ? ' hit' : st.onPace ? ' pace' : ' behind'}" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${st.pct}">
    <span style="width:${st.pct}%"></span><i style="left:${tick}%" title="Where an even pace would have you by now"></i></span>`;
}

// last periods as dots: filled = goal met (against today's goal)
function sgHistHtml(g, period) {
  const h = (g.history || []).slice(-6);
  if (!h.length || !safeInt(g.amount)) return '';
  const fmt = (ts) => new Date(safeInt(ts) * 1000).toLocaleDateString([], period === 'month' ? { month: 'short' } : { month: 'short', day: 'numeric' });
  const met = h.filter((x) => x.hit).length;
  return `<span class="sg-hist" title="Your last ${h.length} ${period === 'month' ? 'months' : 'weeks'} against this goal — ${met} met">${h.map((x) =>
    `<i class="${x.hit ? 'hit' : ''}" title="${period === 'month' ? '' : 'Week of '}${fmt(x.start)}: ${fmtNum(safeInt(x.total))} cr${x.hit ? ' — met' : ''}"></i>`).join('')}</span>`;
}

// ---- My Sales strip ------------------------------------------------------------
function sgRenderStrip() {
  const box = $('#sg-strip');
  if (!box) return;
  const goals = (sgState.data && sgState.data.goals) || {};
  const rows = SG_PERIODS.filter(([k]) => safeInt((goals[k] || {}).amount) > 0).map(([k, , label]) => {
    const g = goals[k];
    const st = sgStatus(g);
    return `<div class="sg-row" data-sgedit="${k}" title="Edit your ${k === 'week' ? 'weekly' : 'monthly'} goal">
      <span class="sg-row-label"><i class="fa-solid fa-bullseye"></i> ${label}</span>
      <span class="sg-row-amt"><b>${fmtNum(safeInt(g.so_far))}</b> of ${fmtNum(safeInt(g.amount))} cr</span>
      ${sgBarHtml(g, st)}
      <span class="sg-row-pct${st.hit ? ' hit' : ''}">${st.pct}%</span>
      <span class="sg-row-line ${st.hit ? 'hit' : st.onPace ? 'pace' : 'behind'}">${escapeHtml(st.line)}</span>
      <span class="sg-row-left settings-sub">${st.hit ? '' : sgLeftText(g.end)}</span>
      ${sgHistHtml(g, k)}
    </div>`;
  });
  box.innerHTML = rows.join('');
  box.hidden = !rows.length;
}

async function sgLoad(force = false) {
  const r = await sgFetch(force);
  if (r && r.ok) sgRenderStrip();
  else if ($('#sg-strip')) $('#sg-strip').hidden = true;   // older site: no goals yet, nothing to show
}

// ---- goal dialog (key-gate) -----------------------------------------------------
function sgModal() {
  let m = $('#sg-modal');
  if (m) return m;
  document.body.insertAdjacentHTML('beforeend', `
  <div id="sg-modal" class="key-gate" hidden>
    <div class="key-gate-card sp-card inv-add-card sg-card" role="dialog" aria-modal="true" aria-labelledby="sg-title">
      <h2 id="sg-title">Sales goals</h2>
      <div class="settings-hint">Set a target for the week, the month, or both, and watch your progress on My Sales and Home.
        Leave a box empty for no goal. You can type 500k or 1.5m.</div>
      ${SG_PERIODS.map(([k, name]) => `
      <div class="inv-add-field sg-field">
        <label class="sp-field-label" for="sg-${k}">${name} <span class="settings-sub">credits</span></label>
        <input id="sg-${k}" type="text" class="form-control filter-input" inputmode="decimal" autocomplete="off" placeholder="No goal">
        <div class="settings-sub sg-ref" id="sg-ref-${k}"></div>
      </div>`).join('')}
      <label class="sg-home"><input type="checkbox" id="sg-home"> Show my progress on Home</label>
      <div class="inv-add-actions">
        <span id="sg-status" class="key-gate-status"></span>
        <button id="sg-cancel" class="btn btn-sm btn-outline-secondary">Cancel</button>
        <button id="sg-save" class="btn btn-sm btn-accent"><i class="fa-solid fa-bullseye"></i> Save goals</button>
      </div>
    </div>
  </div>`);
  m = $('#sg-modal');
  const close = () => { m.hidden = true; };
  $('#sg-cancel').addEventListener('click', close);
  $('#sg-save').addEventListener('click', sgSave);
  bindBackdropClose(m, close);
  m.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') close();
    else if (e.key === 'Enter' && e.target.tagName === 'INPUT' && e.target.type === 'text') { e.preventDefault(); sgSave(); }
  });
  return m;
}

const sgParse = (v) => {
  const t = String(v || '').trim();
  if (!t) return 0;
  const n = typeof SWGTShare !== 'undefined' ? SWGTShare.parseAmount(t) : Number(t.replace(/[, ]/g, ''));
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : NaN;
};
const sgHomeWidgets = () => (typeof homeLayout === 'function' ? homeLayout().widgets.filter((w) => w.type === 'sales_goal') : []);

async function sgOpen(focus = 'week') {
  const m = sgModal();
  $('#sg-status').textContent = '';
  m.hidden = false;
  const r = await sgFetch(true);
  if (!r || !r.ok) {
    $('#sg-status').textContent = (r && r.error) || 'Goals need the latest swgtracker.com update.';
    $('#sg-save').disabled = true;
    return;
  }
  $('#sg-save').disabled = false;
  const goals = r.data.goals || {};
  SG_PERIODS.forEach(([k]) => {
    const g = goals[k] || {};
    $(`#sg-${k}`).value = safeInt(g.amount) ? fmtNum(safeInt(g.amount)) : '';
    // what you actually did lately, so the target is grounded
    const h = (g.history || []).map((x) => safeInt(x.total));
    const last = safeInt(g.prev_total);
    const avg = h.length ? Math.round(h.reduce((a, b) => a + b, 0) / h.length) : 0;
    $(`#sg-ref-${k}`).textContent = h.some((x) => x > 0)
      ? `Last ${k}: ${fmtNum(last)} cr · average of your last ${h.length} ${k}s: ${fmtNum(avg)} cr`
      : '';
  });
  $('#sg-home').checked = sgHomeWidgets().length > 0;
  const f = $(`#sg-${focus === 'month' ? 'month' : 'week'}`);
  f.focus(); f.select();
}

async function sgSave() {
  const vals = {};
  for (const [k, name] of SG_PERIODS) {
    vals[k] = sgParse($(`#sg-${k}`).value);
    if (Number.isNaN(vals[k])) { $('#sg-status').textContent = `${name}: type a number like 500000, 500k or 1.5m.`; $(`#sg-${k}`).focus(); return; }
  }
  const btn = $('#sg-save');
  btn.disabled = true;
  $('#sg-status').textContent = 'Saving…';
  const goals = (sgState.data && sgState.data.goals) || {};
  let last = null;
  for (const [k] of SG_PERIODS) {
    if (safeInt((goals[k] || {}).amount) === vals[k]) continue;
    // eslint-disable-next-line no-await-in-loop
    last = await apiFetch('POST', 'api/sales.php?action=goals', { data: { period: k, amount: vals[k] } });
    if (!last || !last.ok) break;
  }
  btn.disabled = false;
  if (last && !last.ok) { $('#sg-status').textContent = (last.data && last.data.error) || last.error || 'Could not save — try again.'; return; }
  if (last && last.data && last.data.goals) { sgState.data = last.data; sgState.at = Date.now(); }
  sgSyncHome($('#sg-home').checked, vals);
  $('#sg-modal').hidden = true;
  sgRenderStrip();
  toast(vals.week || vals.month ? 'Sales goals saved' : 'Sales goals cleared');
}

// "Show on Home": one widget per goal that's set; unticking takes them all off
function sgSyncHome(on, vals) {
  if (typeof homeLayout !== 'function') return;
  const l = homeLayout();
  const have = new Set(l.widgets.filter((w) => w.type === 'sales_goal').map((w) => w.params && w.params.period));
  let changed = false;
  if (on) {
    SG_PERIODS.forEach(([k, , label], i) => {
      if (!vals[k] || have.has(k)) return;
      l.widgets.push({ id: `w_${Date.now().toString(36)}${i}${Math.random().toString(36).slice(2, 5)}`, type: 'sales_goal', params: { period: k, name: label } });
      changed = true;
    });
    if (changed) l.hidden.delete('glance');   // a widget on a hidden section would be invisible
  } else if (have.size) {
    l.widgets = l.widgets.filter((w) => w.type !== 'sales_goal');
    changed = true;
  }
  // goal amounts changed: Home's cached tiles re-read
  Object.keys(homeState.wdata).forEach((id) => { if (l.widgets.some((w) => w.id === id && w.type === 'sales_goal')) delete homeState.wdata[id]; });
  if (changed) homeSaveLayout();
  if (homeState.loadedAt) renderHome();
}

// ---- Home widget -------------------------------------------------------------------
if (typeof HOME_WIDGETS !== 'undefined') {
  HOME_WIDGETS.sales_goal = {
    name: 'Sales goal', icon: 'fa-bullseye', hint: 'progress toward your weekly or monthly sales target', search: null,
    options: SG_PERIODS.map(([k, , label]) => ({ label, params: { period: k, name: label } })),
    fetch: async () => sgFetch(),
    tile: (w, d, label, attrs) => {
      const period = w.params && w.params.period === 'month' ? 'month' : 'week';
      const g = ((d && d.goals) || {})[period] || {};
      const title = `${label} · ${escapeHtml(period === 'month' ? 'This month' : 'This week')}`;
      if (!safeInt(g.amount)) {
        return homeTile(title, `<span class="hm-link" data-sggoal="${period}">Set a ${period === 'month' ? 'monthly' : 'weekly'} goal</span>`,
          `${fmtNum(safeInt(g.so_far))} cr sold so far`, '', '', attrs);
      }
      const st = sgStatus(g);
      return homeTile(title, `<span class="hm-link" data-hmgo="sales">${fmtShort(safeInt(g.so_far))} of ${fmtShort(safeInt(g.amount))} cr</span>`,
        `${st.pct}% · ${st.hit ? 'goal hit' : sgLeftText(g.end)}`,
        st.hit ? 'Goal hit' : st.onPace ? 'On pace' : st.proj == null ? `${fmtShort(safeInt(g.amount) - safeInt(g.so_far))} to go` : 'Behind pace',
        `<div class="sg-tilebar">${sgBarHtml(g, st)}</div>`, attrs);
    },
  };
}

// ---- wiring (the scripts load at the end of <body>, so the page markup is here) ----
(function sgInit() {
  const head = $('#sales-customers');
  if (head && !$('#sg-open')) {
    head.insertAdjacentHTML('beforebegin', '<button id="sg-open" class="btn btn-sm btn-outline-secondary" title="Set a weekly or monthly sales target and watch your progress"><i class="fa-solid fa-bullseye"></i> Goals</button>');
    $('#sg-open').addEventListener('click', () => sgOpen());
  }
  const cards = $('#sales-cards');
  if (cards && !$('#sg-strip')) {
    cards.insertAdjacentHTML('beforebegin', '<div id="sg-strip" class="sg-strip" hidden></div>');
    $('#sg-strip').addEventListener('click', (e) => {
      const row = e.target.closest('[data-sgedit]');
      if (row) sgOpen(row.dataset.sgedit);
    });
  }
  // Home tile without a goal: "Set a weekly goal" opens the dialog right there
  document.addEventListener('click', (e) => {
    const go = e.target.closest('[data-sggoal]');
    if (go) { e.stopPropagation(); sgOpen(go.dataset.sggoal); }
  }, true);
  // Sales refresh re-reads the goals too
  const ref = document.querySelector('[data-refresh="sales"]');
  if (ref) ref.addEventListener('click', () => { sgState.at = 0; });
}());
