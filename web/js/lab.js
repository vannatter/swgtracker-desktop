/* The Laboratory — min/max workbench.
   Pick a schematic + experiment lines; per ingredient slot, browse the class
   pool (stats, weighted rate, eCPU, stockpile) and assign picks. The bench
   computes the unit-weighted composite per experiment line (+ flat crafting
   boosts) against an editable cap threshold — the point is finding the
   CHEAPEST picks that still cap. Experiments (picks + notes) save to config. */

// The final quality that maxes an experiment line: 1000 (100%), after the boosts.
// The boosts are added to the resources' average, so the cap is not lowered for them;
// it defaulted to 960 until 2026-12-14, which counted the +40 inspiration twice and
// called 971.5 a cap (PhilmorALF, Tawa Rhethma). A saved 960 is that old default.
const LAB_CAP = 1000;
function labMigrateCap(e) {
  if (!e || e.capV >= 2) return e;
  const threshold = !e.threshold || safeInt(e.threshold) === 960 ? LAB_CAP : safeInt(e.threshold);
  const res = e.results || [];
  return { ...e, threshold, capped: res.length > 0 && res.every((r) => r.q != null && r.q >= threshold), capV: 2 };
}

const labState = {
  schematic: null,     // {id, name}
  detail: null,        // schematic payload (formula, resourcesNeeded)
  slots: [],           // [{code, label, className, units, pool, pick}]
  formulas: [],        // [{formulaId, formulaDescription, weights}]
  checked: new Set(),  // selected formulaIds
  boosts: [
    { key: 'ent', label: 'Entertainer inspiration', value: 40, on: false },
    { key: 'bracelet', label: 'Resource bracelet', value: 10, on: false },
  ],
  threshold: LAB_CAP,
  experiments: [],
  currentExpId: null,  // experiment being edited on the bench (null = unsaved draft)
  draftNotes: '',      // notes for a not-yet-saved experiment
  draftName: '',       // name for a not-yet-saved one opened from a shared build (#44)
  homeQuery: '',       // free-text filter on the experiments home page
  homeView: 'cards',   // 'cards' | 'grid' — sticky via lab_settings.homeView
  banned: new Set(),   // resource ids hidden from pools/auto-picks ("no vendor supply")
  groups: [],          // experiment folders [{id, name, sort_order}] — ui key lab_groups (Murt_88, #56)
  grpCollapsed: new Set(),
};

const labIsBanned = (r) => labState.banned.has(String(r.id));

const labClamp01k = (v) => Math.max(0, Math.min(1000, v));

// per-buff meter-segment colors (pink = inspiration, cyan = bracelet)
const LAB_BOOST_COLORS = { ent: '#d36aa7', bracelet: '#3fb6c4' };

// Tiny markdown → HTML for notes (escaped first, so it's safe): #/##/### headings,
// **bold**, *italic*, `code`, - and 1. lists, blank-line paragraphs.
function labMdToHtml(md) {
  const esc = escapeHtml(String(md || ''));
  const lines = esc.split('\n');
  const out = [];
  let list = null; // 'ul' | 'ol'
  const closeList = () => { if (list) { out.push(`</${list}>`); list = null; } };
  for (const raw of lines) {
    const line = raw.trimEnd();
    const inline = (t) => t
      .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
      .replace(/\*(.+?)\*/g, '<i>$1</i>')
      .replace(/`(.+?)`/g, '<code>$1</code>');
    let m;
    if ((m = line.match(/^(#{1,3})\s+(.*)$/))) {
      closeList();
      out.push(`<h${m[1].length + 3}>${inline(m[2])}</h${m[1].length + 3}>`); // h4-h6, page-appropriate
    } else if ((m = line.match(/^[-*]\s+(.*)$/))) {
      if (list !== 'ul') { closeList(); out.push('<ul>'); list = 'ul'; }
      out.push(`<li>${inline(m[1])}</li>`);
    } else if ((m = line.match(/^\d+[.)]\s+(.*)$/))) {
      if (list !== 'ol') { closeList(); out.push('<ol>'); list = 'ol'; }
      out.push(`<li>${inline(m[1])}</li>`);
    } else if (line === '') {
      closeList();
    } else {
      closeList();
      out.push(`<p>${inline(line)}</p>`);
    }
  }
  closeList();
  return out.join('');
}

// Notes are stored as sanitized HTML (WYSIWYG); old notes were markdown/plain.
const LAB_HTML_ALLOWED = { B: 1, STRONG: 1, I: 1, EM: 1, U: 1, UL: 1, OL: 1, LI: 1, P: 1, DIV: 1, BR: 1, H4: 1, H5: 1, H6: 1, CODE: 1 };
function labSanitizeHtml(html) {
  const tpl = document.createElement('template');
  tpl.innerHTML = String(html || '');
  const walk = (node) => {
    [...node.children].forEach((el) => {
      walk(el);
      [...el.attributes].forEach((a) => el.removeAttribute(a.name));
      if (!LAB_HTML_ALLOWED[el.tagName]) el.replaceWith(...el.childNodes);
    });
  };
  walk(tpl.content);
  return tpl.innerHTML;
}
function labNotesHtml(notes) {
  const v = String(notes || '');
  if (!v.trim()) return '';
  // WYSIWYG output can be a bare text node with no tags — but it's still serialized
  // HTML, so a single-line note like "foo&nbsp;" or "a &lt; b" carries entities.
  // Treat anything with a tag OR an HTML entity as HTML; only truly plain legacy
  // notes go through the markdown converter (which escapes, so it must not see entities).
  return /<[a-z][^>]*>|&(?:[a-z]+|#\d+);/i.test(v) ? labSanitizeHtml(v) : labMdToHtml(v);
}

// per-unit cost for the bench: YOUR stockpile cost wins when set (0 = self-mined,
// i.e. free); otherwise the site's clamped eCPU; unvoted resources assume 1.
function labEcpu(r) {
  const mine = labMyCpu(r);
  if (mine !== null) return mine;
  return ecpuClamp(r.cpu, r.status === 1, safeInt(r.planet_mustafar) === 1) || 1;
}

function labMyCpu(r) {
  if (typeof stkState === 'undefined') return null;
  const row = stkState.items.find((i) => String(i.id) === String(r.id));
  const v = row ? row.my_cpu : null;
  return v === null || v === undefined || v === '' ? null : Math.max(0, Number(v));
}

// how many units of this resource you hold (stockpile `stock`); null if not stocked
function labMyStock(r) {
  if (typeof stkState === 'undefined') return null;
  const row = stkState.items.find((i) => String(i.id) === String(r.id));
  if (!row) return null;
  const v = Number(row.stock);
  return Number.isFinite(v) ? v : null;
}

// ---- math ----

// stats normalize against the SLOT's required class caps (the game's math) —
// pass the slot so e.g. SR 475 in a Beyrllius Copper slot (cap 483) rates ~983
function labSlotCaps(slot) {
  return typeof classCaps === 'function' ? classCaps(slot && slot.code) : null;
}

function labQ(res, weights, slot = null) {
  const q = weightedQuality(res, [weights], labSlotCaps(slot));
  return q == null ? 0 : q;
}

function labAvgQ(res, slot = null) {
  const ws = labCheckedWeights();
  if (!ws.length) return 0;
  return ws.reduce((sum, w) => sum + labQ(res, w, slot), 0) / ws.length;
}

// The bench's game math: each stat pools ACROSS slots — unit-weighted average
// over the slots whose pick has the stat; slots that can't have it drop out of
// that stat's average (they do NOT zero it, and their weight is carried by the
// slots that do have it). Confirmed both ways in game: Tibanna Gas Cartridge
// (gas slot has no CD) still caps with server-best picks, while a "count it as
// zero over the full weight" model made capping impossible there.
function labLineValue(weights, picked) {
  let total = 0;
  let wsum = 0;
  let dropped = false;
  for (const [st, w] of Object.entries(weights)) {
    let num = 0;
    let den = 0;
    for (const s of picked) {
      const caps = labSlotCaps(s);
      const cap = caps ? safeInt(caps[st]) : 1000;
      const v = safeInt(s.pick[st]);
      if (v > 0 && cap > 0) { num += s.units * (v / cap) * 1000; den += s.units; }
    }
    if (den > 0) { total += w * (num / den); wsum += w; } else dropped = true;
  }
  if (!wsum) return 0;
  // over the weights' own sum — a 66/33 line is 2/3 + 1/3, not 99% (Asenious: his
  // crafts came out at 99.38% and 95.34%, matching ÷99, where ÷100 showed 98.37 / 94.38)
  return Math.min(1000, total / wsum);
}

function labCheckedWeights() {
  return labState.formulas
    .filter((f) => labState.checked.has(String(f.formulaId)))
    .map((f) => f.weights)
    .filter(Boolean);
}

// Checked lines in the ORDER they were checked — that order IS the priority
// (a JS Set iterates in insertion order, and saved experiments round-trip it).
// When the pool can't cap everything, line #1 gets capped first, then #2 does
// the best it can without hurting #1, and so on — requested by Phlan.
function labCheckedOrdered() {
  return [...labState.checked]
    .map((fid) => labState.formulas.find((f) => String(f.formulaId) === fid))
    .filter((f) => f && f.weights);
}

function labRenderPriorities() {
  const order = [...labState.checked];
  const many = order.length > 1; // one line has nothing to prioritize
  document.querySelectorAll('#lab-formulas [data-labprio]').forEach((el) => {
    const i = order.indexOf(el.dataset.labprio);
    el.textContent = many && i >= 0 ? String(i + 1) : '';
  });
}

function labBoostTotal() {
  return labState.boosts.reduce((sum, b) => sum + (b.on ? safeInt(b.value) : 0), 0);
}

// composite per formula: unit-weighted mean over slots with picks + boosts.
// Returns {byFormula: [{formula, composite, capped}], complete, cost}
function labBench() {
  const picked = labState.slots.filter((s) => s.pick);
  const units = picked.reduce((sum, s) => sum + s.units, 0);
  const complete = picked.length === labState.slots.length && labState.slots.length > 0;
  const boost = labBoostTotal();
  const byFormula = labState.formulas
    .filter((f) => labState.checked.has(String(f.formulaId)))
    .map((f) => {
      // no verdict until EVERY slot is filled — a partial average overpromises
      if (!complete || !units || !f.weights) return { formula: f, composite: null, capped: false };
      const raw = labLineValue(f.weights, picked);
      const composite = labClamp01k(raw + boost);
      // base = resources alone; the meter shows the boost's contribution on top of it
      return { formula: f, composite, base: labClamp01k(raw), boost, capped: composite >= labState.threshold };
    });
  const cost = picked.reduce((sum, s) => sum + s.units * labEcpu(s.pick), 0);
  return { byFormula, complete, picked: picked.length, cost };
}

// ---- rendering ----

function labRelevantStats() {
  const set = new Set();
  for (const w of labCheckedWeights()) Object.keys(w).forEach((s) => set.add(s));
  return set;
}

function labRenderBench() {
  const bench = $('#lab-bench');
  bench.hidden = !labState.schematic; // no empty shell before a schematic is picked
  if (!labState.schematic) { bench.innerHTML = ''; $('#lab-save').disabled = true; $('#lab-savemys').disabled = true; if ($('#lab-share')) $('#lab-share').disabled = true; return; }
  const { byFormula, complete, picked, cost } = labBench();
  $('#lab-save').disabled = false;
  $('#lab-savemys').disabled = false;
  if ($('#lab-share')) $('#lab-share').disabled = !labState.slots.some((sl) => sl.pick); // lab-share.js (#44)

  // the voila moment: last slot just filled → pour the experiment before revealing.
  // First completion gets the full pour; later swaps a quick top-up.
  if (complete && !labState.wasComplete) {
    if (!labState.calculating) {
      labState.calculating = true;
      const fast = labState.celebratedOnce;
      bench.innerHTML = `
        <div class="lab-bench-head"><span class="lab-bench-title">${escapeHtml(labState.schematic.name)}</span></div>
        <div class="lab-calc ${fast ? 'fast' : ''}">
          <div class="lab-calc-label"><i class="fa-solid fa-flask lab-flask"></i> Running experiment…</div>
          <div class="lab-calc-bar"><span class="lab-calc-fill"></span><span class="lab-calc-bubbles"></span></div>
        </div>`;
      setTimeout(() => {
        labState.calculating = false;
        labState.wasComplete = true;
        labState.celebratedOnce = true;
        labRenderBench();
      }, fast ? 620 : 1250);
    }
    return;
  }
  if (!complete) { labState.wasComplete = false; labState.calculating = false; }

  const lines = byFormula.map(({ formula, composite, base, boost, capped }) => {
    const basePct = base == null ? 0 : (base / 1000) * 100;
    const verdict = composite == null
      ? `<span class="stat_off">${picked}/${labState.slots.length} slots filled</span>`
      : capped
        ? `<span class="lab-caps">CAPS</span>`
        : `<span class="lab-nocap">misses by ${(labState.threshold - composite).toFixed(1)}</span>`;
    // stacked meter: resources alone, then one colored segment PER active buff
    // (pink = inspiration, blue = bracelet) so each buff's push is visible
    let cursor = base ?? 0;
    const boostSegs = composite == null ? '' : labState.boosts.filter((b) => b.on).map((b) => {
      const start = cursor;
      const end = Math.min(1000, start + safeInt(b.value));
      cursor = end;
      if (end <= start) return '';
      return `<span class="lab-meter-boost" style="left:${(start / 10).toFixed(1)}%;width:${((end - start) / 10).toFixed(1)}%;background:${LAB_BOOST_COLORS[b.key] || 'var(--accent)'}"
        title="${escapeHtml(b.label)} +${b.value} — resources ${base.toFixed(1)}, total ${composite.toFixed(1)}"></span>`;
    }).join('');
    return `<div class="lab-line">
      <span class="lab-line-name" title="${escapeHtml(formula.formulaDescription || '')}">${escapeHtml(labFormulaShort(formula))}</span>
      <div class="lab-meter"><span class="lab-meter-fill ${capped ? 'ok' : ''}" style="width:${basePct.toFixed(1)}%"></span>${boostSegs}
        <span class="lab-meter-cap" style="left:${(labState.threshold / 10).toFixed(1)}%"></span></div>
      <span class="lab-line-q ${composite != null ? qualityClass(composite / 10) : ''}"
        ${composite != null && boost > 0 ? `title="resources ${base.toFixed(1)} + buffs ${boost}"` : ''}>${composite == null ? '—' : composite.toFixed(1)}</span>
      ${verdict}
    </div>`;
  }).join('');

  bench.innerHTML = `${labBenchHeadHtml(cost, complete)}
    <div class="${labState.wasComplete ? 'lab-reveal' : ''}">
    ${lines || '<div class="empty-state is-compact">Select at least one experiment line.</div>'}
    </div>`;
  labBindBenchActions();
  labRenderDebug();
}

// "How this is calculated" — the bench arithmetic spelled out for anyone curious (nerd
// mode): one card per checked line, a row per weighted stat showing which picks pool into
// its average (a pick without the stat sits out of that stat's pool), then the weighted
// rollup + boosts against the cap. Folded by default; the fold is remembered.
function labRenderDebug() {
  const box = $('#lab-debug');
  if (!box) return;
  const picked = labState.slots.filter((s) => s.pick);
  const on = labState.schematic && picked.length;
  box.hidden = !on;
  if (!on) { box.innerHTML = ''; return; }
  const open = localStorage.getItem('lab_calc_open') === '1';
  const boost = labBoostTotal();
  const lines = labState.formulas.filter((f) => labState.checked.has(String(f.formulaId)) && f.weights);
  const secs = lines.map((f) => {
      const rows = Object.entries(f.weights).map(([st, w]) => {
        let num = 0;
        let den = 0;
        const parts = picked.map((s) => {
          const caps = labSlotCaps(s);
          const cap = caps ? safeInt(caps[st]) : 1000;
          const v = safeInt(s.pick[st]);
          if (v > 0 && cap > 0) {
            num += s.units * (v / cap) * 1000;
            den += s.units;
            return `<span class="lab-dbg-chip" title="${escapeHtml(s.pick.name)}: ${st.toUpperCase()} ${v} of a ${cap} cap, weighted by ${s.units} units"><b>${escapeHtml(s.pick.name)}</b> <span class="lab-dbg-num">${v}<span class="lab-dbg-cap">/${cap}</span></span> <span class="lab-dbg-units">×${s.units}u</span></span>`;
          }
          return `<span class="lab-dbg-chip lab-dbg-out" title="${escapeHtml(s.pick.name)} has no ${st.toUpperCase()}, so it doesn't count toward this stat"><b>${escapeHtml(s.pick.name)}</b> <span class="lab-dbg-units">no ${st.toUpperCase()}</span></span>`;
        }).join('');
        const avg = den > 0 ? num / den : 0;
        return `<tr><td class="lab-dbg-stat">${st.toUpperCase()}</td><td class="lab-dbg-w">${w}%</td><td class="lab-dbg-pool">${parts}</td>
          <td class="lab-dbg-avg">${den > 0 ? `<b>${avg.toFixed(1)}</b><span class="lab-dbg-cap"> over ${den}u</span>` : '<span class="lab-dbg-miss">no pick has it</span>'}</td></tr>`;
      }).join('');
      const raw = labLineValue(f.weights, picked);
      const final = labClamp01k(raw + boost);
      const caps = final >= labState.threshold;
      return `<div class="lab-dbg-sec">
        <div class="lab-dbg-title">${escapeHtml(f.formulaDescription || '')}</div>
        <table class="lab-dbg-table"><thead><tr><th>Stat</th><th>Weight</th><th>Picks that count <span class="settings-sub">value / slot cap × units</span></th><th>Average</th></tr></thead>
        <tbody>${rows}</tbody></table>
        <div class="lab-dbg-sum">Weighted average <b>${raw.toFixed(2)}</b> + boosts <b>${boost}</b> = <b>${final.toFixed(2)}</b>
          <span class="lab-dbg-vs">vs cap at ${labState.threshold}</span>
          ${caps ? '<span class="lab-caps lab-dbg-verdict"><i class="fa-solid fa-circle-check"></i> caps</span>' : `<span class="lab-nocap lab-dbg-verdict"><i class="fa-solid fa-circle-xmark"></i> misses by ${(labState.threshold - final).toFixed(1)}</span>`}</div>
      </div>`;
    }).join('');
  box.innerHTML = `<section class="hm-section lab-dbg-fold${open ? '' : ' collapsed'}">
      <div class="hm-head" data-labdbgtoggle><i class="fa-solid fa-glasses hm-icon"></i><span class="hm-title">How this is calculated</span><span class="hm-count">${lines.length} line${lines.length === 1 ? '' : 's'}</span><span class="hm-headright">each stat averages over the picks that have it</span><i class="fa-solid fa-chevron-down hm-caret"></i></div>
      <div class="hm-body">${secs || '<div class="settings-sub">Tick an experiment line to see its arithmetic.</div>'}</div>
    </section>`;
}

function labBenchHeadHtml(cost, complete) {
  return `<div class="lab-bench-head">
      <span class="lab-bench-title">${escapeHtml(labState.schematic.name)}</span>
      <span class="lab-cost" title="Σ units × eCPU of your picks">est. cost <b>${fmtNum(Math.round(cost))}</b> cr${complete ? '' : ' (incomplete)'}</span>
      <span class="lab-bench-actions">
        <button id="lab-auto-best" class="btn btn-sm btn-outline-secondary" title="Best in-spawn resource per slot">Best in spawn</button>
        <button id="lab-auto-stock" class="btn btn-sm btn-outline-secondary" title="Best resource you already own, per slot">Best in stockpile</button>
        <button id="lab-auto-cheap" class="btn btn-sm btn-outline-secondary" title="Cheapest picks that still cap every selected line">Cheapest that caps</button>
        <button id="lab-auto-cheapstock" class="btn btn-sm btn-outline-secondary" title="Cheapest picks that cap, using only resources you own">Cheapest in stockpile</button>
        <button id="lab-clear" class="btn btn-sm btn-outline-secondary">Clear</button>
      </span>
    </div>`;
}

function labBindBenchActions() {
  $('#lab-auto-best').addEventListener('click', () => labAutoPick('best'));
  $('#lab-auto-stock').addEventListener('click', () => labAutoPick('stock'));
  $('#lab-auto-cheap').addEventListener('click', () => labAutoPick('cheap'));
  $('#lab-auto-cheapstock').addEventListener('click', () => labAutoPick('cheapstock'));
  $('#lab-clear').addEventListener('click', () => {
    // frozen picks survive Clear — unfreeze via the padlock for a full wipe
    const kept = labState.slots.filter((s) => s.locked && s.pick).length;
    labState.slots.forEach((s, i) => {
      if (s.locked && s.pick) { s.collapsed = true; return; }
      s.pick = null;
      s.collapsed = i !== 0;
    });
    labState.wasComplete = false;
    labRenderAll();
    if (kept) toast(`Kept ${kept} frozen slot${kept > 1 ? 's' : ''} — click the padlock to unfreeze`);
  });
}

function labFormulaShortText(desc) {
  return String(desc || '').replace(/\s*[A-Z]{2}=\d+%?\s*/g, ' ').trim() || 'Formula';
}
function labFormulaShort(f) {
  return labFormulaShortText(f.formulaDescription);
}

function labStatCellHtml(res, stat, relevant) {
  const v = safeInt(res[stat]);
  if (v <= 0) return `<td class="stat stat_off ${relevant ? 'lab-rel' : 'lab-dim'}">—</td>`;
  const cap = safeInt(res[`${stat}_max`]) || 1000;
  return `<td class="stat ${qualityClass((v / cap) * 100)} ${relevant ? 'lab-rel' : 'lab-dim'}">${v}</td>`;
}

function labSlotVisibleRows(slot) {
  let rated = slot.pool.map((r) => ({ r, q: labAvgQ(r, slot) }));
  // in-spawn lens: the pool narrows to what's harvestable right now
  if (slot.spawnOnly) rated = rated.filter((x) => safeInt(x.r.status) === 1);
  const query = (slot.query || '').trim().toLowerCase();
  if (query) {
    // search the class pool (banned included, so they can be un-banned) —
    // this is also how you bench a deliberately shitty resource
    return rated.filter((x) => (x.r.name || '').toLowerCase().includes(query))
      .sort((a, b) => b.q - a.q).slice(0, 30);
  }
  const usable = rated.filter((x) => !labIsBanned(x.r)); // hidden never suggested
  const show = new Map();
  if (slot.spawnOnly) {
    // the in-spawn slice is small — show all of it, best first
    [...usable].sort((a, b) => b.q - a.q).slice(0, 30).forEach((x) => show.set(x.r.id, x));
  } else {
    const byRate = [...usable].sort((a, b) => b.q - a.q);
    byRate.slice(0, 10).forEach((x) => show.set(x.r.id, x));
    [...usable].sort((a, b) => labEcpu(a.r) - labEcpu(b.r))
      .slice(0, 5).forEach((x) => show.set(x.r.id, x));
    usable.filter((x) => stkState.resourceIds.has(String(x.r.id))).forEach((x) => show.set(x.r.id, x));
  }
  if (slot.showBanned) rated.filter((x) => labIsBanned(x.r)).forEach((x) => show.set(x.r.id, x));
  if (slot.pick) {
    // pin from the FULL pool: a despawned pick must stay visible in spawn view
    const pr = slot.pool.find((r) => r.id === slot.pick.id);
    if (pr) show.set(pr.id, { r: pr, q: labAvgQ(pr, slot) });
  }
  // best first — stockpiled rows are highlighted in place, not floated
  // (floating them read as "these are the best", which they usually aren't)
  return [...show.values()].sort((a, b) => b.q - a.q);
}

// hover chip for a pool row: name — category — score — age, one line, docked
// to the right of the cell (initTooltips places rich tips beside, not over).
// Score is the site's value_rating (0–100), not the slot Rate.
function labResTipHtml(r) {
  const t = safeInt(r.timestamp);
  const days = t ? Math.max(0, Math.floor((Date.now() / 1000 - t) / 86400)) : null;
  const score = r.value_rating == null ? null : safeInt(r.value_rating);
  return [
    `<b>${escapeHtml(r.name)}</b>`,
    escapeHtml(r.type_name || ''),
    score === null ? '' : `<span class="${qualityClass(score)}">score ${score}</span>`,
    days === null ? '' : (days === 0 ? 'spawned today' : `${days} day${days === 1 ? '' : 's'} old`),
  ].filter(Boolean).join(' — ');
}

function labSlotTbodyHtml(slot) {
  const rel = labRelevantStats();
  const stats = ['oq', 'cr', 'cd', 'dr', 'hr', 'ma', 'sr', 'ut', 'fl', 'pe'];
  const rows = labSlotVisibleRows(slot);
  if (!rows.length) {
    return (slot.query || '').trim()
      ? '<tr><td colspan="15"><div class="empty-state is-compact">Nothing in this class matches that search.</div></td></tr>'
      : `<tr><td colspan="15" class="stat_off lab-pool-empty">
          Couldn\u2019t load this class pool \u2014 <a role="button" data-poolretry="${labState.slots.indexOf(slot)}">retry</a></td></tr>`;
  }
  return rows.map(({ r, q }) => `
    <tr class="lab-row ${slot.pick && slot.pick.id === r.id ? 'lab-picked' : ''} ${stkState.resourceIds.has(String(r.id)) ? 'lab-stocked' : ''} ${labIsBanned(r) ? 'lab-banned' : ''}" data-rid="${r.id}">
      <td class="pin-cell">${r.status === 1 ? '<span class="lab-live" title="In spawn"></span>' : ''}</td>
      <td class="col-name res-name" data-richtip="${escapeHtml(labResTipHtml(r))}">${escapeHtml(r.name)}
        ${stkState.resourceIds.has(String(r.id)) ? (() => {
          const s = labMyStock(r);
          return s !== null && s > 0
            ? `<span class="lab-stock" title="In your stockpile: ${fmtNum(s)} units">\u2713 ${fmtShort(s)}</span>`
            : '<span class="lab-stock" title="In your stockpile">\u2713 stock</span>';
        })() : ''}</td>
      <td class="stat ${qualityClass(q / 10)}">${q.toFixed(1)}</td>
      ${stats.map((st) => labStatCellHtml(r, st, rel.has(st))).join('')}
      <td class="stat ${labMyCpu(r) !== null ? 'lab-mycpu' : ''}" title="${labMyCpu(r) !== null
        ? 'your stockpile cost per unit'
        : ecpuClamp(r.cpu, r.status === 1, safeInt(r.planet_mustafar) === 1) ? 'estimated credits per unit' : 'no eCPU votes yet \u2014 cost math assumes 1'}">${
        labMyCpu(r) !== null ? labMyCpu(r) : (ecpuClamp(r.cpu, r.status === 1, safeInt(r.planet_mustafar) === 1) || '~1')}</td>
      <td class="pin-cell lab-ban-cell" data-ban="${r.id}"
        title="${labIsBanned(r) ? 'Hidden from suggestions \u2014 click to unhide' : 'Hide from consideration \u2014 e.g. no vendor supply despite the eCPU'}">
        <i class="fa-solid ${labIsBanned(r) ? 'fa-eye' : 'fa-eye-slash'}"></i></td>
    </tr>`).join('');
}

function labRenderSlots() {
  const wrap = $('#lab-slots');
  if (!labState.schematic) { wrap.innerHTML = ''; return; }
  const rel = labRelevantStats();
  const stats = ['oq', 'cr', 'cd', 'dr', 'hr', 'ma', 'sr', 'ut', 'fl', 'pe'];

  wrap.innerHTML = labState.slots.map((slot, si) => `<div class="lab-slot" data-si="${si}">
      <div class="lab-slot-head lab-slot-toggle" title="${slot.collapsed ? 'Expand' : 'Collapse'}">
        <i class="fa-solid ${slot.collapsed ? 'fa-caret-right' : 'fa-caret-down'} lab-caret"></i>
        ${slot.pick ? '<i class="fa-solid fa-circle-check lab-done" title="Slot filled"></i>' : ''}
        <span class="lab-slot-name">${escapeHtml(slot.className)}</span>
        <span class="mys-type">${escapeHtml(slot.label)} \u00b7 ${slot.units} units</span>
        <span class="lab-slot-pick">${(() => {
          if (!slot.pick) return '<span class="stat_off">no pick</span>';
          const q = labAvgQ(slot.pick, slot);
          const short = labState.threshold - q;
          const drag = short > 0
            ? `<span class="lab-drag" title="This pick scores below the cap \u2014 it drags the average down by ${short.toFixed(0)} across ${slot.units} units">\u25bc ${short.toFixed(0)}</span>`
            : '';
          const lock = `<button type="button" class="lab-lock ${slot.locked ? 'on' : ''}" data-lock="${si}"
            title="${slot.locked
              ? 'Frozen \u2014 auto-pick buttons and Clear keep this resource; click to unfreeze'
              : 'Freeze this pick \u2014 Best in spawn / stockpile / cheapest will build around it'}">
            <i class="fa-solid ${slot.locked ? 'fa-lock' : 'fa-lock-open'}"></i></button>`;
          return `${lock}<span class="lab-picked-chip ${slot.locked ? 'lab-picked-frozen' : ''}">${escapeHtml(slot.pick.name)} \u00b7 ${q.toFixed(1)}</span> ${drag}`;
        })()}</span>
      </div>
      <div class="lab-slot-body" ${slot.collapsed ? 'hidden' : ''}>
      <div class="lab-slot-controls">
        <select class="form-select filter-select lab-slot-stockpick" data-slotstock="${si}" title="Pick straight from your stockpile">
          ${(() => {
            const stocked = slot.pool
              .filter((r) => stkState.resourceIds.has(String(r.id)))
              .map((r) => ({ r, q: labAvgQ(r, slot) }))
              .sort((a, b) => b.q - a.q);
            return `<option value="">My stockpile (${stocked.length})\u2026</option>` + stocked.map((x) =>
              `<option value="${x.r.id}" ${slot.pick && String(slot.pick.id) === String(x.r.id) ? 'selected' : ''}>${escapeHtml(x.r.name)} \u2014 ${x.q.toFixed(1)}</option>`).join('');
          })()}
        </select>
        ${(() => {
          const n = slot.pool.filter((r) => safeInt(r.status) === 1).length;
          return `<button type="button" class="lab-hidden-chip lab-spawn-chip ${slot.spawnOnly ? 'on' : ''}" data-spawnonly="${si}"
            title="${slot.spawnOnly ? 'Back to the full pool (top rated + cheapest + your stockpile)' : 'Only show resources currently in spawn'}">
            <span class="lab-live"></span> ${n} in spawn</button>`;
        })()}
        <input type="text" class="form-control filter-input lab-slot-search" data-slotsearch="${si}"
          placeholder="Search any ${escapeHtml(slot.className)}\u2026" value="${escapeHtml(slot.query || '')}" autocomplete="off">
        ${(() => {
          const n = slot.pool.filter((r) => labIsBanned(r)).length;
          if (!n) return '';
          return `<button type="button" class="lab-hidden-chip ${slot.showBanned ? 'on' : ''}" data-showbanned="${si}"
            title="${slot.showBanned ? 'Stop showing hidden resources' : 'Show them (dimmed) so you can unhide'}">
            <i class="fa-solid fa-eye-slash"></i> ${n} hidden</button>`;
        })()}
      </div>
      <table class="data-grid lab-grid"><thead><tr>
        <th class="pin-cell"></th><th class="col-name">Resource</th>
        <th>Rate</th>
        ${stats.map((st) => `<th class="${rel.has(st) ? 'lab-rel-h' : 'lab-dim'}">${st.toUpperCase()}</th>`).join('')}
        <th>eCPU</th><th class="pin-cell"></th>
      </tr></thead><tbody>${labSlotTbodyHtml(slot)}</tbody></table>
      </div>
    </div>`).join('');
}

function labRenderAll() {
  $('#lab-empty').hidden = !!labState.schematic;
  labRenderBench();
  labRenderSlots();
  labRenderNotes();
}

// ---- bench notes (markdown; click to edit, blur to render+save) ----

function labCurrentNotes() {
  if (labState.currentExpId) {
    const e = labState.experiments.find((x) => x.id === labState.currentExpId);
    return e ? (e.notes || '') : '';
  }
  return labState.draftNotes;
}

function labRenderNotes() {
  $('#lab-notes-wrap').hidden = !labState.schematic;
  if (!labState.schematic) return;
  const editor = $('#lab-notes-editor');
  if (document.activeElement === editor) return; // don't stomp mid-typing
  editor.innerHTML = labNotesHtml(labCurrentNotes());
}

async function labSaveNotes(value) {
  if (labState.currentExpId) {
    const e = labState.experiments.find((x) => x.id === labState.currentExpId);
    if (e && e.notes !== value) {
      e.notes = value;
      await labPersistExperiments();
      toast('Notes saved');
    }
  } else {
    labState.draftNotes = value; // rides along until Save Experiment
  }
  labRenderNotes();
}

// ---- auto picks ----

function labAutoPick(mode) {
  const ws = labCheckedWeights();
  if (!ws.length) { toast('Select at least one experiment line', false); return; }
  labState.wasComplete = false; // auto-fills re-run the ceremony too

  if (mode === 'best' || mode === 'stock') {
    // Per-slot sources, hoisted — the cascade below rescans them many times.
    // A frozen slot's only candidate is its locked pick: the initial assignment
    // keeps it and the swap cascade can't trade it away (Phlan's request).
    const srcBySlot = labState.slots.map((slot) => (slot.locked && slot.pick
      ? [slot.pick]
      : mode === 'best'
        ? slot.pool.filter((r) => r.status === 1 && !labIsBanned(r))
        : slot.pool.filter((r) => stkState.resourceIds.has(String(r.id)) && !labIsBanned(r))));

    // Start from best-average picks — when every line can cap, this is already
    // the answer and the cascade below changes nothing.
    let empty = 0;
    labState.slots.forEach((slot, i) => {
      const source = srcBySlot[i];
      if (!source.length) { empty++; slot.pick = null; slot.collapsed = false; return; }
      slot.pick = source.reduce((best, r) => (!best || labAvgQ(r, slot) > labAvgQ(best, slot) ? r : best), null);
      slot.collapsed = true;
    });

    // Priority cascade: raise each line IN CHECK ORDER via single-slot swaps,
    // never letting an already-processed line fall below what it achieved
    // (capped lines only have to STAY capped — surplus above the cap may be
    // traded away to help the lines after them).
    const lines = labCheckedOrdered();
    const lineVal = (f) => {
      const picked = labState.slots.filter((s) => s.pick);
      return picked.length ? labLineValue(f.weights, picked) + labBoostTotal() : 0;
    };
    const floors = [];
    for (const f of lines) {
      let guard = 300;
      while (lineVal(f) < labState.threshold && guard-- > 0) {
        let bestSwap = null;
        for (let i = 0; i < labState.slots.length; i++) {
          const slot = labState.slots[i];
          if (!slot.pick) continue;
          const orig = slot.pick;
          const cur = lineVal(f);
          for (const r of srcBySlot[i]) {
            if (r.id === orig.id) continue;
            slot.pick = r;
            const v = lineVal(f);
            if (v > cur + 0.01 && (!bestSwap || v > bestSwap.v)
                && floors.every((fl) => lineVal(fl.f) >= fl.floor - 0.01)) {
              bestSwap = { slot, r, v };
            }
          }
          slot.pick = orig;
        }
        if (!bestSwap) break; // this line is as high as it goes
        bestSwap.slot.pick = bestSwap.r;
      }
      floors.push({ f, floor: Math.min(lineVal(f), labState.threshold) });
    }

    if (lines.length > 1) {
      const capped = floors.filter((fl) => lineVal(fl.f) >= labState.threshold).length;
      const firstMiss = floors.find((fl) => lineVal(fl.f) < labState.threshold);
      toast(capped === lines.length
        ? `All ${lines.length} lines cap`
        : `${capped} of ${lines.length} line${lines.length === 1 ? '' : 's'} cap in priority order`
          + (firstMiss ? ` — ${labFormulaShort(firstMiss.f)} misses by ${(labState.threshold - lineVal(firstMiss.f)).toFixed(1)}` : ''));
    }
    if (mode === 'stock') {
      const next = labState.slots.find((s) => !s.pick);
      if (next) next.collapsed = false;
    }
    if (empty) {
      toast(`${empty} slot${empty > 1 ? 's have' : ' has'} `
        + (mode === 'best' ? 'nothing in spawn right now' : 'nothing usable in your stockpile'), false);
    }
    labRenderAll();
    return;
  }

  // cheapest-that-caps (optionally stockpile-only): start with the cheapest per
  // slot, then greedily take the swap with the best deficit-closed-per-credit
  // until every line caps (or stuck)
  const stockOnly = mode === 'cheapstock';
  const cost = (r) => labEcpu(r);
  const cands = labState.slots.map((slot) => {
    // frozen slot: its locked pick is the whole candidate list — the cost
    // optimizer prices the rest of the bench around it
    if (slot.locked && slot.pick) return [{ r: slot.pick, q: labAvgQ(slot.pick, slot) }];
    const source = (stockOnly
      ? slot.pool.filter((r) => stkState.resourceIds.has(String(r.id)))
      : slot.pool).filter((r) => !labIsBanned(r));
    const rated = source.map((r) => ({ r, q: labAvgQ(r, slot) })).sort((a, b) => b.q - a.q);
    return rated.slice(0, 60).concat(
      [...rated].sort((a, b) => cost(a.r) - cost(b.r)).slice(0, 20));
  });
  labState.slots.forEach((slot, i) => {
    slot.pick = cands[i].reduce((best, x) =>
      (!best || cost(x.r) < cost(best) || (cost(x.r) === cost(best) && labAvgQ(x.r, slot) > labAvgQ(best, slot)) ? x.r : best), null);
  });
  if (stockOnly && labState.slots.some((s) => !s.pick)) {
    const n = labState.slots.filter((s) => !s.pick).length;
    toast(`${n} slot${n > 1 ? 's have' : ' has'} nothing in your stockpile — filled the rest`, false);
  }

  // deficit over the ACTIVE lines only — when capping everything turns out to
  // be impossible, lines get sacrificed from the BOTTOM of the priority order
  // (check order) instead of leaving an arbitrary half-done spread.
  const order = labCheckedOrdered();
  const active = new Set(order.map((f) => String(f.formulaId)));
  const deficit = () => labBench().byFormula.reduce((sum, l) =>
    sum + (!active.has(String(l.formula.formulaId)) ? 0
      : l.composite == null ? 1e9 : Math.max(0, labState.threshold - l.composite)), 0);

  let guard = 200;
  const dropped = [];
  while (deficit() > 0 && guard-- > 0) {
    let best = null;
    for (let i = 0; i < labState.slots.length; i++) {
      const slot = labState.slots[i];
      const before = deficit();
      const current = slot.pick;
      if (!current && stockOnly) continue; // nothing owned for this slot
      for (const { r } of cands[i]) {
        if (current && r.id === current.id) continue;
        slot.pick = r;
        const reduced = before - deficit();
        const dCost = (cost(r) - (current ? cost(current) : 0)) * slot.units;
        if (reduced > 0.01) {
          const score = reduced / Math.max(1, dCost); // deficit closed per credit
          if (!best || score > best.score) best = { i, r, score };
        }
      }
      slot.pick = current;
    }
    if (!best) {
      // stuck — give up on the lowest-priority line still missing its cap
      const bench = labBench().byFormula;
      const victim = [...order].reverse().find((f) => active.has(String(f.formulaId))
        && ((bench.find((l) => String(l.formula.formulaId) === String(f.formulaId)) || {}).composite ?? -1) < labState.threshold);
      if (!victim || active.size <= 1) break;
      active.delete(String(victim.formulaId));
      dropped.push(victim);
    } else {
      labState.slots[best.i].pick = best.r;
    }
  }
  if (dropped.length) {
    toast(`Couldn't cap everything — kept the higher-priority lines and let `
      + `${dropped.map((f) => labFormulaShort(f)).join(', ')} go`, false);
  } else if (deficit() > 0) {
    toast('Capping unreachable with known spawns — showing the closest cheap setup', false);
  }
  labState.slots.forEach((s) => { s.collapsed = !!s.pick; });
  labRenderAll();
}

// ---- schematic loading ----

// "Open in Lab" from a schematic page or a My Schematics entry (Ideas #75, Canda):
// a fresh, unsaved experiment on that schematic — try spawns before committing.
// The Lab's first load ends on its home view, so finish it before switching.
async function labOpenWith(id, name) {
  if (!safeInt(id)) return;
  if (!loadedPages.has('lab')) { loadedPages.add('lab'); await loadLab(); }
  showPage('lab');
  $('#lab-new').click();            // same blank slate as + New experiment
  await labLoadSchematic(id, name || '');
}

async function labLoadSchematic(id, name) {
  labState.schematic = { id: safeInt(id), name };
  labState.detail = null;
  labState.slots = [];
  $('#lab-formulas').innerHTML = '';
  $('#lab-bench').hidden = false;
  $('#lab-bench').innerHTML = `
    <div class="lab-bench-head"><span class="lab-bench-title">${escapeHtml(name)}</span></div>
    <div class="lab-calc">
      <div class="lab-calc-label"><i class="fa-solid fa-flask lab-flask"></i> Gathering reagents…</div>
      <div class="lab-calc-bar"><span class="lab-calc-fill lab-calc-slosh"></span><span class="lab-calc-bubbles"></span></div>
    </div>`;
  $('#lab-empty').hidden = true;

  let res;
  try { res = await api().get_schematic(String(id)); }
  catch (e) { res = { ok: false }; }
  const det = res.ok && res.data ? (res.data.schematic || res.data) : null;
  if (!det) { $('#lab-bench').innerHTML = '<div class="empty-state is-compact">Couldn’t load that schematic.</div>'; return; }
  labState.detail = det;

  labState.formulas = (det.formula || []).filter((f) => f.active !== false)
    .map((f) => ({ ...f, weights: mysParseWeights(f.formulaDescription) }));
  labState.checked = new Set(labState.formulas.map((f) => String(f.formulaId)));
  $('#lab-formulas').innerHTML = labState.formulas.map((f) => `
    <label class="sp-formula" title="Check order sets priority — line #1 gets capped first when everything can't cap; uncheck and recheck to reorder">
      <input type="checkbox" data-labfid="${escapeHtml(String(f.formulaId))}" checked>
      <span class="sp-formula-box"><i class="fa-solid fa-check"></i></span>
      <span class="lab-prio" data-labprio="${escapeHtml(String(f.formulaId))}"></span>
      <span>${escapeHtml(f.formulaDescription || '')}</span>
    </label>`).join('');
  labRenderPriorities();

  // stockpile FIRST — the pools always include your stocked resources, even
  // ones a size-capped best-first query would drop
  if (typeof stkState !== 'undefined' && !stkState.items.length) {
    try { await syncStockpile(); } catch (_) { /* stockpile column just stays empty */ }
  }
  const stockIds = typeof stkState !== 'undefined' && stkState.resourceIds ? [...stkState.resourceIds] : [];

  // pools per slot, from the mirror — SEQUENTIAL: concurrent js_api calls with
  // multi-MB payloads drop responses in WKWebView, which read as empty slots
  const needed = det.resourcesNeeded || [];
  const pools = [];
  for (const n of needed) {
    let pool = [];
    for (let attempt = 0; attempt < 2 && !pool.length; attempt++) {
      try {
        const r = await classPool(String(n.id), stockIds);
        pool = (r.ok && r.data) || [];
      } catch (e) {
        api().log_js('error', `lab pool ${n.id} attempt ${attempt}: ${e}`);
      }
    }
    pools.push(pool);
  }
  labState.slots = needed.map((n, i) => ({
    code: String(n.id), label: n.desc || n.resourceName || 'Slot',
    className: n.resourceName || '', units: Math.max(1, safeInt(n.units)),
    pool: pools[i], pick: null,
    collapsed: i !== 0, // wizard flow: work slot by slot, first one open
  }));
  labState.wasComplete = false;
  labState.celebratedOnce = false; // fresh schematic earns the full pour again
  labState.currentExpId = null;
  labState.draftNotes = '';
  labState.draftName = ''; // a shared build opened on the bench names itself (lab-share.js)
  labRenderAll();
}

// ---- diary ----

// Experiments + settings live in the account (api/prefs.php ui keys — the website's
// Laboratory reads and writes the same two), with the local config as the offline
// copy. The account copy wins on load; an app that had experiments before the
// account knew any pushes them up once, so nothing is lost in the move.
// lab_groups is the app's own key: the website's Laboratory rewrites lab_settings whole,
// so folders live apart from it (experiments carry their folder as e.group)
const LAB_KEYS = ['lab_experiments', 'lab_settings', 'lab_groups'];
async function labCloudGet() {
  try {
    const r = await apiGetShared('api/prefs.php'); // joins one already in flight (shared.js)
    return r.ok && r.data && r.data.ui ? r.data.ui : null;
  } catch (_) { return null; } // offline / older site — the local copy stands
}
async function labCloudPut(key, value) {
  try { const r = await apiFetch('PUT', 'api/prefs.php', { data: { ui: { [key]: value } } }); return !!r.ok; }
  catch (_) { return false; }
}
async function labSave(key, value) {
  await api().set_config(key, value);
  return labCloudPut(key, value);
}
// local config merged with the account copy (account wins; local-only keys are pushed up)
async function labLoadConfig() {
  const res = await api().get_config();
  const local = (res.ok && res.data) || {};
  const cloud = await labCloudGet();
  const out = { lab_experiments: local.lab_experiments, lab_settings: local.lab_settings, lab_groups: local.lab_groups };
  if (cloud) {
    for (const k of LAB_KEYS) {
      if (cloud[k] != null) {
        out[k] = cloud[k];
        try { await api().set_config(k, cloud[k]); } catch (_) { /* cache only */ }
      } else if (local[k] != null && !(Array.isArray(local[k]) && !local[k].length)) {
        labCloudPut(k, local[k]);
      }
    }
  }
  return out;
}

async function labPersistGroups() {
  try {
    await labSave('lab_groups', { groups: labState.groups, collapsed: [...labState.grpCollapsed] });
  } catch (_) { toast('Couldn’t save experiment groups', false); }
}

async function labPersistExperiments() {
  // the account copy is best-effort: until the site has ui prefs (or while offline)
  // the local config alone keeps them, silently
  try { await labSave('lab_experiments', labState.experiments); }
  catch (_) { toast('Couldn’t save experiments', false); }
}

// ---- views: home (experiment cards) <-> workbench ----

function labShowView(view) {
  const home = view === 'home';
  $('#lab-home').hidden = !home;
  $('#lab-work').hidden = home;
  $('#lab-new').hidden = !home;
  $('#lab-home-tools').hidden = !home;
  $('#lab-back').hidden = home;
  $('#lab-save').hidden = home;
  $('#lab-savemys').hidden = home;
  if ($('#lab-share')) $('#lab-share').hidden = home;
  if (home) $('#lab-mys-pop').hidden = true;
  if (home) labRenderHome();
}

function labExpBadge(e) {
  if (e.capped) return '<span class="lab-badge ok" title="Caps"><i class="fa-solid fa-circle-check"></i></span>';
  const worst = (e.results || []).reduce((m, r) =>
    (r.q != null && (m === null || r.q < m) ? r.q : m), null);
  if (worst === null) return '<span class="lab-badge off" title="Incomplete — not all slots were filled"><i class="fa-solid fa-circle-question"></i></span>';
  return `<span class="lab-badge miss" title="${((e.threshold || LAB_CAP) - worst).toFixed(0)} short of cap"><i class="fa-solid fa-ban"></i></span>`;
}

function labExpMeters(e) {
  const threshold = e.threshold || LAB_CAP;
  return (e.results || []).map((r) => {
    const q = r.q;
    const ok = q != null && q >= threshold;
    return `<div class="lab-mini-line">
      <span class="lab-mini-name" title="${escapeHtml(r.desc || '')}">${escapeHtml(labFormulaShortText(r.desc))}</span>
      <div class="lab-meter lab-mini-meter">
        <span class="lab-meter-fill ${ok ? 'ok' : ''}" style="width:${q == null ? 0 : Math.min(100, q / 10).toFixed(1)}%"></span>
        <span class="lab-meter-cap" style="left:${(threshold / 10).toFixed(1)}%"></span>
      </div>
      <span class="lab-mini-q ${q != null ? qualityClass(q / 10) : 'stat_off'}">${q == null ? '—' : q.toFixed(0)}</span>
    </div>`;
  }).join('');
}

// notes are stored as HTML; flatten to plain text so the filter can search them
function labNotesText(notes) {
  const d = document.createElement('div');
  d.innerHTML = labNotesHtml(notes);
  return (d.textContent || '').replace(/\s+/g, ' ').trim();
}

// everything an experiment is searchable by: name, schematic, resources, notes
function labExpHaystack(e) {
  return [e.name, e.schematic_name, ...(e.picks || []).map((p) => p.name), labNotesText(e.notes)]
    .filter(Boolean).join(' • ').toLowerCase();
}

function labFilterExperiments() {
  const list = [...labState.experiments].reverse();
  const q = (labState.homeQuery || '').trim().toLowerCase();
  if (!q) return list;
  const terms = q.split(/\s+/);
  return list.filter((e) => { const h = labExpHaystack(e); return terms.every((t) => h.includes(t)); });
}

// grid view: one row per experiment; the same data-* actions the cards use
function labHomeGridHtml(list) {
  const row = (e) => labGridRowHtml(e);
  const secs = labSections(list);
  const body = secs
    ? secs.map((sec) => grpTableHeaderHtml(sec.key, sec.name, sec.items.length, labState.grpCollapsed.has(sec.key), sec.key !== 'un', 7, 'col-actions', sec.key !== 'un')
        + (labState.grpCollapsed.has(sec.key) ? '' : sec.items.map(row).join(''))).join('')
    : list.map(row).join('');
  return `<div class="table-wrap"><table class="data-grid"><thead><tr>
      <th class="col-name">Name</th><th class="col-text">Schematic</th><th class="col-text">Picks</th>
      <th class="col-text">Result</th><th class="col-num">Cost</th><th class="col-text">Saved</th><th class="col-actions"></th>
    </tr></thead><tbody>${body}</tbody></table></div>`;
}

// folders, in order, with Unfiled last — null when there are no folders (flat list).
// While filtering, folders with no matches drop out so the results stay tight.
function labSections(list) {
  if (!labState.groups.length) return null;
  const secs = grpSections(labState.groups, list, (e) => e.group);
  return (labState.homeQuery || '').trim() ? secs.filter((s) => s.items.length) : secs;
}

function labGridRowHtml(e) {
  return [e].map((e) => `<tr data-eid="${e.id}"${labState.groups.length ? ' draggable="true"' : ''}>
    <td class="col-name"><span class="lab-exp-name" data-rename="${e.id}" title="Click to rename">${escapeHtml(e.name)}</span></td>
    <td class="col-text">${escapeHtml(e.schematic_name)}</td>
    <td class="col-text lab-picks-cell">${(e.picks || []).slice(0, 4).map((p) =>
      `<span class="mys-loadout lab-pick-pill" data-pillres="${escapeHtml(p.name)}" title="${escapeHtml(p.slot)}">${escapeHtml(p.name)}</span>`).join(' ')
      || '<span class="stat_off">—</span>'}</td>
    <td class="col-text">${labExpBadge(e)}</td>
    <td class="col-num">${fmtNum(e.cost)} cr</td>
    <td class="col-text">${fmtAgoTip(e.created)}</td>
    <td class="col-actions">
      <button class="btn btn-icon" data-load="${e.id}" title="Open on bench"><i class="fa-solid fa-flask"></i></button>
      <button class="btn btn-icon" data-savemys="${e.id}" title="Save as a draft My Schematics entry"><i class="fa-solid fa-scroll"></i></button>
      <button class="btn btn-icon" data-shareexp="${e.id}" title="Share this build — get a code other crafters can open in their Laboratory"><i class="fa-solid fa-share-nodes"></i></button>
      <button class="btn btn-icon" data-delexp="${e.id}" title="Delete"><i class="fa-solid fa-trash-can"></i></button>
    </td>
  </tr>`).join('');
}

function labPaintViewToggle() {
  const btn = $('#lab-viewtoggle');
  if (!btn) return;
  const grid = labState.homeView === 'grid';
  btn.innerHTML = `<i class="fa-solid ${grid ? 'fa-grip-vertical' : 'fa-table-cells-large'}"></i>`;
  btn.title = grid ? 'Switch to card view' : 'Switch to grid view';
}

function labRenderHome() {
  const wrap = $('#lab-exps');
  const total = labState.experiments.length;
  const q = (labState.homeQuery || '').trim();
  const list = labFilterExperiments();

  $('#lab-home-clear').hidden = !q;
  $('#lab-home-count').textContent = q ? `${list.length} of ${total}` : '';
  $('#lab-home-empty').hidden = total > 0;
  $('#lab-home-nomatch').hidden = !(total > 0 && list.length === 0);
  if (total > 0 && list.length === 0) {
    $('#lab-home-nomatch').innerHTML = `Nothing matches <b>${escapeHtml(q)}</b>. `
      + '<a role="button" data-homeclear>Clear the filter</a>.';
  }

  wrap.classList.toggle('lab-exps-grid', labState.homeView === 'grid');
  if (labState.homeView === 'grid') {
    wrap.innerHTML = labHomeGridHtml(list);
    return;
  }
  const secs = labSections(list);
  wrap.classList.toggle('lab-exps-grouped', !!secs);
  if (secs) {
    wrap.innerHTML = secs.map((sec) => {
      const collapsed = labState.grpCollapsed.has(sec.key);
      return `<div class="grp-sec">${grpHeaderHtml(sec.key, sec.name, sec.items.length, collapsed, 'experiments')}
        <div class="grp-cards lab-grp-cards" data-lgroup="${sec.key}"${collapsed ? ' hidden' : ''}>${sec.items.map(labCardHtml).join('')}</div></div>`;
    }).join('');
    return;
  }
  wrap.innerHTML = list.map(labCardHtml).join('');
}

function labCardHtml(e) {
  return [e].map((e) => `
    <div class="lab-exp-card" data-eid="${e.id}"${labState.groups.length ? ' draggable="true"' : ''}>
      <div class="lab-exp-hd">
        <div class="lab-exp-top">
          <span class="lab-exp-name" data-rename="${e.id}" title="Click to rename">${escapeHtml(e.name)}
            <i class="fa-solid fa-pen lab-rename-pen"></i></span>
          ${labExpBadge(e)}
        </div>
        <div class="lab-exp-meters">${labExpMeters(e)}</div>
      </div>
      <div class="lab-exp-body">
        <div class="lab-exp-picks">${(e.picks || []).slice(0, 6).map((p) =>
          `<span class="mys-loadout lab-pick-pill" data-pillres="${escapeHtml(p.name)}" title="${escapeHtml(p.slot)} — click to filter by this resource">${escapeHtml(p.name)}</span>`).join(' ')}</div>
        <div class="lab-notes-view lab-card-notes">${labNotesHtml(e.notes)
          || '<div class="empty-state is-compact">No notes yet — open it on the bench to add some.</div>'}</div>
      </div>
      <div class="lab-exp-foot">
        <span>
          <button class="btn btn-sm btn-outline-secondary" data-load="${e.id}"><i class="fa-solid fa-flask"></i> Open on bench</button>
          <button class="btn btn-sm btn-outline-secondary" data-savemys="${e.id}"
                  title="Save as a draft My Schematics entry — lines + picked resources carry over"><i class="fa-solid fa-scroll"></i> My Schematic</button>
          <button class="btn btn-icon al-rule-btn" data-shareexp="${e.id}" title="Share this build — get a code other crafters can open in their Laboratory"><i class="fa-solid fa-share-nodes"></i></button>
          <button class="btn btn-icon al-rule-btn" data-delexp="${e.id}" title="Delete"><i class="fa-solid fa-trash-can"></i></button>
        </span>
        <span class="lab-exp-when">${fmtNum(e.cost)} cr · ${fmtAgoTip(e.created)} · ${escapeHtml(e.schematic_name)}</span>
      </div>
    </div>`).join('');
}

// ---- experiment folders (#56) ----
// Same look and handling as Harvesters / Factories: New group names itself inline,
// click a header to fold it, drag headers to reorder, drag a card (or grid row) onto
// a folder to file it. Stored in the account (lab_groups), so the website keeps them.
function labNewGroup() {
  const g = { id: 'g' + Date.now().toString(36), name: 'New group',
    sort_order: labState.groups.reduce((m, x) => Math.max(m, safeInt(x.sort_order) + 1), 0) };
  labState.groups.push(g);
  labRenderHome();
  labPersistGroups();
  grpBeginRename('#lab-exps', g.id, g, labRenderHome, async () => { await labPersistGroups(); return { ok: true }; });
}

function labFileExperiment(eid, key) {
  const e = labState.experiments.find((x) => String(x.id) === String(eid));
  if (!e) return;
  const want = key === 'un' ? undefined : key;
  if (e.group === want) return;
  e.group = want;
  labRenderHome();
  labPersistExperiments();
}

function initLabGroups() {
  grpWireGroups('#lab-exps', {
    groups: () => labState.groups,
    collapsed: () => labState.grpCollapsed,
    render: () => { labRenderHome(); labPersistGroups(); },
    onReorder: async () => { await labPersistGroups(); return { ok: true }; },
    persistRename: async () => { await labPersistGroups(); return { ok: true }; },
    onDelete: (key) => {
      labState.groups = labState.groups.filter((g) => String(g.id) !== String(key));
      labState.experiments.forEach((e) => { if (String(e.group) === String(key)) e.group = undefined; });
      labState.grpCollapsed.delete(String(key));
      labRenderHome();
      labPersistGroups();
      labPersistExperiments();
    },
  });
  // cards / grid rows → a folder (its header or its body)
  let dragEid = null;
  const wrap = $('#lab-exps');
  wrap.addEventListener('dragstart', (e) => {
    const el = e.target.closest('.lab-exp-card[draggable="true"], tr[data-eid][draggable="true"]');
    if (!el) return;
    dragEid = el.dataset.eid;
    el.classList.add('lab-dragging');
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', 'exp:' + dragEid);
  });
  const target = (e) => {
    const hd = e.target.closest('[data-grpkey]');
    if (hd) return hd.dataset.grpkey;
    const body = e.target.closest('[data-lgroup]');
    if (body) return body.dataset.lgroup;
    const row = e.target.closest('tr[data-eid]');   // grid: a row files into its section
    if (row) {
      let prev = row.previousElementSibling;
      while (prev && !prev.dataset.grpkey) prev = prev.previousElementSibling;
      return prev ? prev.dataset.grpkey : null;
    }
    return null;
  };
  wrap.addEventListener('dragover', (e) => {
    if (!dragEid) return;
    const key = target(e);
    wrap.querySelectorAll('.stk-reorder-over').forEach((el) => el.classList.remove('stk-reorder-over'));
    if (key == null) return;
    e.preventDefault();
    const hd = wrap.querySelector(`[data-grpkey="${key}"]`);
    if (hd) hd.classList.add('stk-reorder-over');
  });
  wrap.addEventListener('drop', (e) => {
    if (!dragEid) return;
    const key = target(e);
    if (key != null) { e.preventDefault(); labFileExperiment(dragEid, key); }
  });
  wrap.addEventListener('dragend', () => {
    wrap.querySelectorAll('.lab-dragging, .stk-reorder-over').forEach((el) => el.classList.remove('lab-dragging', 'stk-reorder-over'));
    dragEid = null;
  });
  $('#lab-newgroup').addEventListener('click', labNewGroup);
}

// promote an experiment to a My Schematics entry: same schematic + tracked
// lines, with every picked resource assigned — a draft you can craft from
async function labSaveAsMySchematic(exp, btn, customName) {
  if (btn) btn.disabled = true;
  const body = {
    schematic_id: exp.schematic_id,
    formulas: (exp.formula_ids || []).join(','),
    custom_name: customName
      || ((exp.name && exp.name !== exp.schematic_name) ? exp.name : 'Lab draft'),
    resources: (exp.picks || []).map((p) => ({
      resource_type: p.code, resource_label: p.slot, resource_name: p.name })),
  };
  let res;
  try { res = await apiFetch('POST', 'api/my_schematics.php', { data: body }); }
  catch (e) { res = { ok: false, error: String(e) }; }
  if (btn) btn.disabled = false;
  if (res.ok) {
    // experiment notes ride along as the schematic's notes
    if (exp.notes && res.data && res.data.user_schematic_id) {
      apiFetch('PUT', 'api/my_schematics.php', {
        data: { user_schematic_id: res.data.user_schematic_id, notes: exp.notes },
      }).catch(() => {});
    }
    toast(`Saved to My Schematics — ${body.custom_name}`);
  } else if (String(res.error || '').toLowerCase().includes('already')) {
    toast('Already in My Schematics (same schematic + lines)', false);
  } else {
    toast(res.error || 'Save to My Schematics failed', false);
  }
}

// bench state as a portable experiment shape — what "Add to My Schematics"
// sends without requiring the experiment to be saved first (snickerfritz)
function labBenchSnapshot() {
  if (!labState.schematic) return null;
  const existing = labState.currentExpId
    && labState.experiments.find((x) => x.id === labState.currentExpId);
  return {
    schematic_id: labState.schematic.id,
    name: (existing && existing.name) || labState.draftName || labState.schematic.name,
    schematic_name: labState.schematic.name,
    formula_ids: [...labState.checked],
    picks: labState.slots.filter((s) => s.pick).map((s) => ({
      slot: s.label, code: s.code, id: s.pick.id, name: s.pick.name })),
    notes: (existing && existing.notes) || labState.draftNotes,
  };
}

// pull the saved experiments back from config and re-render (header refresh button)
async function labReloadExperiments() {
  const btn = $('#lab-home-refresh');
  const ico = btn && btn.querySelector('i');
  if (ico) ico.classList.add('fa-spin');
  try {
    const cfg = await labLoadConfig();
    labState.experiments = (cfg.lab_experiments || []).map(labMigrateCap);
    labRenderHome();
  } catch (_) { toast('Couldn’t reload experiments', false); }
  if (ico) ico.classList.remove('fa-spin');
}

// set the home filter and re-render (used by the search box and resource-pill clicks)
function labSetHomeQuery(q) {
  labState.homeQuery = q || '';
  const box = $('#lab-home-search');
  if (box && box.value !== labState.homeQuery) box.value = labState.homeQuery;
  labRenderHome();
}

async function labSaveExperiment() {
  if (!labState.schematic) return;
  const { byFormula, cost } = labBench();
  const capped = byFormula.length > 0 && byFormula.every((l) => l.capped);
  const existing = labState.currentExpId
    && labState.experiments.find((x) => x.id === labState.currentExpId);
  const entry = {
    id: existing ? existing.id : String(Date.now()),
    name: existing ? existing.name : (labState.draftName || labState.schematic.name), // rename on the card

    schematic_id: labState.schematic.id,
    schematic_name: labState.schematic.name,
    formula_ids: [...labState.checked],
    picks: labState.slots.filter((s) => s.pick).map((s) => ({
      slot: s.label, code: s.code, id: s.pick.id, name: s.pick.name })),
    boosts: labState.boosts.filter((b) => b.on).map((b) => b.key),
    threshold: labState.threshold,
    capV: 2,
    results: byFormula.map((l) => ({ desc: l.formula.formulaDescription, q: l.composite })),
    capped, cost: Math.round(cost),
    notes: existing ? existing.notes : labState.draftNotes,
    created: existing ? existing.created : Math.floor(Date.now() / 1000),
    group: existing ? existing.group : undefined,   // re-saving keeps its folder
  };
  if (existing) labState.experiments[labState.experiments.indexOf(existing)] = entry;
  else labState.experiments.push(entry);
  await labPersistExperiments();
  labShowView('home'); // save lands you back on the experiments page
  toast(`Experiment saved${capped ? ' — CAPS' : ''} — add your notes on the card`);
}

async function labLoadExperiment(e) {
  labShowView('work');
  labState.threshold = e.threshold || labState.threshold;
  const expId = e.id;
  $('#lab-threshold').value = labState.threshold;
  labState.boosts.forEach((b) => { b.on = (e.boosts || []).includes(b.key); });
  labRenderBoosts();
  await labLoadSchematic(e.schematic_id, e.schematic_name);
  if (e.formula_ids?.length) {
    labState.checked = new Set(e.formula_ids.map(String)); // array order = saved priority
    document.querySelectorAll('#lab-formulas [data-labfid]').forEach((box) => {
      box.checked = labState.checked.has(box.dataset.labfid);
    });
    labRenderPriorities();
  }
  // a schematic can take the same class twice (Interplanetary Survey Droid: two
  // Chemical slots) — match slot name + class, each slot once, so the second
  // pick no longer lands on the first slot and leaves its own empty (Murt_88)
  const used = new Set();
  for (const p of e.picks || []) {
    const free = labState.slots.filter((s) => !used.has(s) && s.code === String(p.code));
    const slot = free.find((s) => s.label === p.slot) || free[0];
    if (slot) {
      used.add(slot);
      slot.pick = slot.pool.find((r) => String(r.id) === String(p.id)) || null;
      slot.collapsed = !!slot.pick;
    }
  }
  labState.currentExpId = expId; // bench edits (incl. notes) belong to this experiment
  labState.wasComplete = true;   // loading a finished experiment shouldn't re-run the ceremony
  labState.celebratedOnce = true;
  labRefreshSchemList(); // re-render the chooser so the highlight comes from state, not class fiddling
  labRenderAll();
}

// ---- boosts / settings ----

function labRenderBoosts() {
  // color strip on each row = that buff's meter-segment color (explicit legend)
  $('#lab-boosts').innerHTML = labState.boosts.map((b, i) => `
    <label class="lab-boost">
      <span class="lab-boost-swatch" style="background:${LAB_BOOST_COLORS[b.key] || 'var(--accent)'}"></span>
      <input type="checkbox" class="form-check-input" data-boost="${i}" ${b.on ? 'checked' : ''}
        style="accent-color:${LAB_BOOST_COLORS[b.key] || 'var(--accent)'}">
      <span>${escapeHtml(b.label)}</span>
      <span class="lab-boost-val">+<input type="number" class="form-control filter-input" data-boostval="${i}"
        value="${b.value}" min="0" max="200"></span>
    </label>`).join('');
}

async function labPersistSettings() {
  try {
    await labSave('lab_settings', {
      threshold: labState.threshold,
      capV: 2,
      boosts: labState.boosts.map((b) => ({ key: b.key, on: b.on, value: b.value })),
      banned: [...labState.banned],
      homeView: labState.homeView,
    });
  } catch (_) { /* non-fatal */ }
}

// ---- init ----

async function loadLab() {
  try {
    const cfg = await labLoadConfig();
    {
      labState.experiments = (cfg.lab_experiments || []).map(labMigrateCap);
      const lg = cfg.lab_groups || {};
      labState.groups = Array.isArray(lg.groups) ? lg.groups.filter((g) => g && g.id && g.name) : [];
      labState.grpCollapsed = new Set((lg.collapsed || []).map(String));
      const ls = cfg.lab_settings || {};
      const t = safeInt(ls.threshold);
      if (t && (ls.capV >= 2 || t !== 960)) labState.threshold = Math.min(LAB_CAP, t); // a 960 saved before capV is the old default
      $('#lab-threshold').value = labState.threshold;
      for (const saved of ls.boosts || []) {
        const b = labState.boosts.find((x) => x.key === saved.key);
        if (b) { b.on = !!saved.on; b.value = safeInt(saved.value) || b.value; }
      }
      labState.banned = new Set((ls.banned || []).map(String));
      if (ls.homeView === 'grid' || ls.homeView === 'cards') labState.homeView = ls.homeView;
    }
  } catch (_) { /* defaults */ }
  labPaintViewToggle();
  labRenderBoosts();
  labShowView('home');
  labRefreshSchemList();
}

let labListSeq = 0;
async function labRefreshSchemList() {
  const seq = ++labListSeq;
  const search = $('#lab-schem-search').value.trim();
  const category = $('#lab-schem-cat').value;
  const list = $('#lab-schem-list');

  let pinnedRows = [];
  if (!search && !category) {
    try {
      const pinRes = await api().get_pinned_schematics();
      const ids = (pinRes.ok && pinRes.data) || [];
      if (ids.length) {
        const names = await api().get_schematic_names(ids);
        if (names.ok && names.data) {
          pinnedRows = ids.filter((id) => names.data[String(id)])
            .map((id) => ({ id, ...names.data[String(id)], pinned: true }));
        }
      }
    } catch (_) { /* fine */ }
  }
  let rows = [];
  try {
    const res = await api().search_schematics({ search, category, page: 1 });
    rows = (res.ok && res.data && (res.data.results || [])) || [];
  } catch (_) { /* offline fallback answers */ }
  if (seq !== labListSeq) return;

  const pinnedIds = new Set(pinnedRows.map((p) => String(p.id)));
  const items = [...pinnedRows, ...rows.filter((s) => !pinnedIds.has(String(s.id))).slice(0, 60)];
  const sel = labState.schematic ? String(labState.schematic.id) : '';
  list.innerHTML = items.map((s) => `
    <div class="al-schem-row ${String(s.id) === sel ? 'sel' : ''}" data-sid="${escapeHtml(String(s.id))}"
         data-sname="${escapeHtml(s.name || '')}">
      ${s.pinned ? '<i class="fa-solid fa-thumbtack al-schem-star" title="Pinned"></i>' : '<span class="al-schem-star"></span>'}
      <span class="al-schem-name">${escapeHtml(s.name || '')}</span>
      <span class="al-schem-prof">${escapeHtml(s.parent || '')}</span>
    </div>`).join('') || '<div class="mysd-opt-none">No schematics match.</div>';
}

function initLab() {
  initLabGroups();
  // "How this is calculated" folds under its header (remembered)
  $('#lab-debug')?.addEventListener('click', (e) => {
    const h = e.target.closest('[data-labdbgtoggle]'); if (!h) return;
    const sec = h.closest('.lab-dbg-fold'); const open = sec.classList.toggle('collapsed') ? '0' : '1';
    try { localStorage.setItem('lab_calc_open', open); } catch (_) {}
  });
  getCategories().then((res) => { // one shared copy per session (shared.js)
    const cats = (res.ok && res.data && (res.data.schematic_categories || [])) || [];
    const parents = [...new Set(cats.map((c) => c.parent).filter(Boolean))].sort();
    $('#lab-schem-cat').innerHTML = '<option value="">All professions</option>'
      + parents.map((p) => `<option value="${escapeHtml(p)}">${escapeHtml(p)}</option>`).join('');
  }).catch(() => {});

  let t = null;
  $('#lab-schem-search').addEventListener('input', () => { clearTimeout(t); t = setTimeout(labRefreshSchemList, 250); });
  $('#lab-schem-cat').addEventListener('change', () => labRefreshSchemList());
  $('#lab-schem-list').addEventListener('click', (e) => {
    const row = e.target.closest('.al-schem-row');
    if (!row || !row.dataset.sid) return;
    document.querySelectorAll('#lab-schem-list .al-schem-row').forEach((r) => r.classList.toggle('sel', r === row));
    labLoadSchematic(row.dataset.sid, row.dataset.sname);
  });

  $('#lab-formulas').addEventListener('change', (e) => {
    const box = e.target.closest('[data-labfid]');
    if (!box) return;
    if (box.checked) labState.checked.add(box.dataset.labfid);
    else labState.checked.delete(box.dataset.labfid);
    labRenderPriorities();
    labRenderAll();
  });

  // stockpile dropdown per slot: instant pick from what you own
  $('#lab-slots').addEventListener('change', (e) => {
    const sel = e.target.closest('[data-slotstock]');
    if (!sel || !sel.value) return;
    const slot = labState.slots[safeInt(sel.dataset.slotstock)];
    if (!slot) return;
    const r = slot.pool.find((x) => String(x.id) === sel.value);
    if (!r) return;
    slot.pick = r;
    slot.collapsed = true;
    labState.wasComplete = false;
    const next = labState.slots.find((s) => !s.pick);
    if (next) next.collapsed = false;
    labRenderAll();
  });

  // per-slot search: swap only that slot's tbody so the input keeps focus
  $('#lab-slots').addEventListener('input', (e) => {
    const inp = e.target.closest('[data-slotsearch]');
    if (!inp) return;
    const slot = labState.slots[safeInt(inp.dataset.slotsearch)];
    if (!slot) return;
    slot.query = inp.value;
    inp.closest('.lab-slot').querySelector('tbody').innerHTML = labSlotTbodyHtml(slot);
  });

  $('#lab-slots').addEventListener('click', (e) => {
    const retry = e.target.closest('[data-poolretry]');
    if (retry) { labRetryPool(safeInt(retry.dataset.poolretry)); return; }
    const lock = e.target.closest('[data-lock]');
    if (lock) { // before the header check — the padlock lives inside the toggle row
      const slot = labState.slots[safeInt(lock.dataset.lock)];
      if (slot && slot.pick) { slot.locked = !slot.locked; labRenderSlots(); }
      return;
    }
    const head = e.target.closest('.lab-slot-toggle');
    if (head) {
      const slot = labState.slots[safeInt(head.closest('.lab-slot').dataset.si)];
      if (slot) { slot.collapsed = !slot.collapsed; labRenderSlots(); }
      return;
    }
    const reveal = e.target.closest('[data-showbanned]');
    if (reveal) {
      const slot = labState.slots[safeInt(reveal.dataset.showbanned)];
      if (slot) { slot.showBanned = !slot.showBanned; labRenderSlots(); }
      return;
    }
    const spawn = e.target.closest('[data-spawnonly]');
    if (spawn) {
      const slot = labState.slots[safeInt(spawn.dataset.spawnonly)];
      if (slot) { slot.spawnOnly = !slot.spawnOnly; labRenderSlots(); }
      return;
    }
    const banCell = e.target.closest('[data-ban]');
    if (banCell) {
      const id = String(banCell.dataset.ban);
      if (labState.banned.has(id)) labState.banned.delete(id); else labState.banned.add(id);
      labPersistSettings();
      labRenderAll(); // suggestions + any pick costs re-evaluate
      return;
    }
    const tr = e.target.closest('tr.lab-row');
    if (!tr) return;
    const slot = labState.slots[safeInt(tr.closest('.lab-slot').dataset.si)];
    if (!slot) return;
    const r = slot.pool.find((x) => String(x.id) === tr.dataset.rid);
    const unpick = slot.pick && String(slot.pick.id) === tr.dataset.rid;
    slot.pick = unpick ? null : r;
    if (unpick) slot.locked = false; // removing the pick thaws the slot
    labState.wasComplete = false; // swaps re-run the experiment ceremony
    slot.collapsed = !unpick; // picking folds the section; unpicking reopens it
    if (!unpick) {
      const next = labState.slots.find((s) => !s.pick); // wizard: open the next empty slot
      if (next) next.collapsed = false;
    }
    labRenderAll();
  });

  $('#lab-boosts').addEventListener('change', (e) => {
    const box = e.target.closest('[data-boost]');
    if (box) labState.boosts[safeInt(box.dataset.boost)].on = box.checked;
    const val = e.target.closest('[data-boostval]');
    if (val) labState.boosts[safeInt(val.dataset.boostval)].value = safeInt(val.value);
    labPersistSettings();
    labRenderBench();
  });
  $('#lab-threshold').addEventListener('change', () => {
    // 1–1000 like the website: quality tops out at 1000, so a higher cap can never be met
    labState.threshold = Math.max(1, Math.min(LAB_CAP, safeInt($('#lab-threshold').value) || LAB_CAP));
    $('#lab-threshold').value = labState.threshold;
    labPersistSettings();
    labRenderBench();
  });

  $('#lab-save').addEventListener('click', labSaveExperiment);

  // -> My Schematics: a small anchored popover asks for the optional loadout
  // name, then ports either the bench state or a saved experiment card
  // (snickerfritz). labMysTarget: null = snapshot the bench at confirm time.
  const labMysPop = $('#lab-mys-pop');
  let labMysTarget = null;
  const labOpenMysPop = (anchor, exp) => {
    labMysTarget = exp || null;
    const r = anchor.getBoundingClientRect();
    labMysPop.hidden = false;
    $('#lab-mys-name').value = (exp && exp.name && exp.name !== exp.schematic_name) ? exp.name : '';
    labMysPop.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - 320))}px`;
    labMysPop.style.top = r.bottom + labMysPop.offsetHeight + 8 < window.innerHeight
      ? `${r.bottom + 4}px` : `${r.top - labMysPop.offsetHeight - 4}px`;
    $('#lab-mys-name').focus();
  };
  $('#lab-savemys').addEventListener('click', (e) => {
    e.stopPropagation();
    if (labState.schematic) labOpenMysPop(e.currentTarget, null);
  });
  const labMysGo = async () => {
    const exp = labMysTarget || labBenchSnapshot();
    if (!exp) return;
    labMysPop.hidden = true;
    await labSaveAsMySchematic(exp, $('#lab-savemys'), $('#lab-mys-name').value.trim());
    labMysTarget = null;
  };
  $('#lab-mys-go').addEventListener('click', labMysGo);
  $('#lab-mys-name').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') labMysGo();
    if (e.key === 'Escape') labMysPop.hidden = true;
  });
  document.addEventListener('click', (e) => {
    if (!labMysPop.hidden && !e.target.closest('#lab-mys-pop, #lab-savemys')) labMysPop.hidden = true;
  });
  $('#lab-new').addEventListener('click', () => {
    // blank slate — a new experiment must pick its own schematic
    labState.schematic = null;
    labState.detail = null;
    labState.slots = [];
    labState.formulas = [];
    labState.checked = new Set();
    labState.currentExpId = null;
    labState.draftNotes = '';
    labState.draftName = '';
    labState.wasComplete = false;
    labState.celebratedOnce = false;
    $('#lab-formulas').innerHTML = '';
    $('#lab-schem-search').value = '';
    document.querySelectorAll('#lab-schem-list .al-schem-row').forEach((r) => r.classList.remove('sel'));
    labShowView('work');
    labRenderAll();
  });
  $('#lab-back').addEventListener('click', () => labShowView('home'));

  // home filter: free-text across name/resource/schematic/notes
  $('#lab-home-search').addEventListener('input', (e) => labSetHomeQuery(e.target.value));
  $('#lab-home-search').addEventListener('keydown', (e) => {
    if (e.key === 'Escape') labSetHomeQuery('');
  });
  $('#lab-home-clear').addEventListener('click', () => { labSetHomeQuery(''); $('#lab-home-search').focus(); });
  $('#lab-home-nomatch').addEventListener('click', (e) => {
    if (e.target.closest('[data-homeclear]')) labSetHomeQuery('');
  });
  $('#lab-home-refresh').addEventListener('click', () => labReloadExperiments());
  $('#lab-viewtoggle').addEventListener('click', () => {
    labState.homeView = labState.homeView === 'grid' ? 'cards' : 'grid';
    labPaintViewToggle();
    labRenderHome();
    labPersistSettings(); // sticky across sessions
  });

  // bench notes: WYSIWYG contenteditable + mini toolbar; saves on blur.
  // SCOPED to the lab page — the notes dialogs elsewhere wire their own
  // toolbars, and a document-wide sweep here double-bound them (every command
  // ran twice: bold on, bold instantly off — buttons looked dead)
  wireRichToolbar($('#page-lab'));
  $('#lab-notes-editor').addEventListener('blur', () => {
    labSaveNotes(labSanitizeHtml($('#lab-notes-editor').innerHTML));
  });

  $('#lab-exps').addEventListener('click', async (e) => {
    const pill = e.target.closest('[data-pillres]');
    if (pill) { labSetHomeQuery(pill.dataset.pillres); return; }
    const ren = e.target.closest('[data-rename]');
    if (ren) {
      const exp = labState.experiments.find((x) => x.id === ren.dataset.rename);
      if (!exp) return;
      ren.outerHTML = `<input type="text" class="form-control filter-input lab-rename-input"
        data-renamein="${exp.id}" value="${escapeHtml(exp.name)}" maxlength="80">`;
      const inp = document.querySelector(`[data-renamein="${exp.id}"]`);
      inp.focus();
      inp.select();
      return;
    }
    const load = e.target.closest('[data-load]');
    if (load) {
      const exp = labState.experiments.find((x) => x.id === load.dataset.load);
      if (exp) labLoadExperiment(exp);
      return;
    }
    const mys = e.target.closest('[data-savemys]');
    if (mys) {
      e.stopPropagation(); // the document click-away handler must not instantly close it
      const exp = labState.experiments.find((x) => x.id === mys.dataset.savemys);
      if (exp) labOpenMysPop(mys, exp); // same naming popover as the bench button
      return;
    }
    const share = e.target.closest('[data-shareexp]');
    if (share) {
      const exp = labState.experiments.find((x) => x.id === share.dataset.shareexp);
      if (exp && typeof lshOpenShare === 'function') lshOpenShare(exp);
      return;
    }
    const del = e.target.closest('[data-delexp]');
    if (del) {
      if (!confirmArm(del, 'Click again to delete this experiment')) return;
      labState.experiments = labState.experiments.filter((x) => x.id !== del.dataset.delexp);
      labRenderHome();
      labPersistExperiments();
    }
  });
  $('#lab-exps').addEventListener('focusout', (e) => {
    const inp = e.target.closest('[data-renamein]');
    if (inp) {
      const exp = labState.experiments.find((x) => x.id === inp.dataset.renamein);
      const name = inp.value.trim();
      if (exp && name && name !== exp.name) {
        exp.name = name;
        labPersistExperiments();
      }
      labRenderHome();
    }
  });
  $('#lab-exps').addEventListener('keydown', (e) => {
    if (e.target.closest('[data-renamein]') && (e.key === 'Enter' || e.key === 'Escape')) {
      if (e.key === 'Escape') e.target.value = ''; // discard — focusout ignores empty
      e.target.blur();
    }
  });
}
