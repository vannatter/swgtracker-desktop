/* Schematic Builder — community-submitted schematics (api/user_schematics.php).
   Drafts save server-side (auto-saved as you type, resumable from any machine);
   Submit publishes immediately as an UNVERIFIED schematic that other app users
   confirm in-app (3 confirmations = verified). Requested by the community after
   the missing-schematics thread. */

const sbState = {
  drafts: [],
  cur: null,          // {id, status, body} — body is the working object
  dirty: false,
  saveTimer: null,
  classNodes: [],     // [{code, desc, depth}] from fetchCategoryNodes
  classByDesc: new Map(),
  cats: [],           // [{category_id, description, parent}]
  verifyVotes: 3,
  compSearchTimer: null,
};

const sbEmptyBody = () => ({
  name: '', description: '', category_id: 0, quality: 'std', size: 1,
  type: 'Learned', crate_size: 100, manufactured: true, // manufacturable → factory crates of 100 by default
  resources: [], formulas: [], components: [],
});

const SB_STATS = ['OQ', 'CR', 'CD', 'DR', 'HR', 'MA', 'SR', 'UT', 'FL', 'PE'];

// ---- data ----

async function sbLoadMeta() {
  if (sbState.cats.length) return;
  try {
    const res = await apiFetch('GET', 'api/user_schematics.php', { params: { action: 'meta' } });
    if (res.ok && res.data) {
      sbState.cats = res.data.categories || [];
      sbState.verifyVotes = safeInt(res.data.verify_votes) || 3;
      sbState.compCats = res.data.component_categories || []; // game category slots ("Armor Core")
    }
  } catch (_) { /* the editor shows a deploy hint instead */ }
  if (!sbState.classNodes.length && typeof fetchCategoryNodes === 'function') {
    const nodes = await fetchCategoryNodes(true);
    if (nodes) {
      // the parent's name rides along: "Fruit" and "Fruits" look alike in a
      // filtered list, and a community recipe got saved with the wrong one (Okoto)
      const stack = [];
      sbState.classNodes = nodes.map((n) => {
        stack.length = n.depth;
        const parent = n.depth ? (stack[n.depth - 1] || '') : '';
        stack[n.depth] = n.desc;
        return { ...n, parent };
      });
      sbState.classNodes.forEach((n) => sbState.classByDesc.set(n.desc.toLowerCase(), n));
    }
  }
}

async function sbLoadDrafts() {
  try {
    const res = await apiFetch('GET', 'api/user_schematics.php');
    sbState.drafts = (res.ok && res.data && res.data.drafts) || [];
    if (!res.ok) {
      $('#sb-list-empty').textContent = 'Community schematics need the site update — deploy api/user_schematics.php and refresh.';
      $('#sb-list-empty').hidden = false;
    }
  } catch (_) { sbState.drafts = []; }
  sbRenderList();
}

function sbMarkDirty() {
  sbState.dirty = true;
  $('#sb-savestate').textContent = 'saving…';
  clearTimeout(sbState.saveTimer);
  sbState.saveTimer = setTimeout(sbSave, 900);
  sbRenderProgress();
}

// readiness: mirrors the server's submit validation so the bar hits 100%
// exactly when Submit will succeed (name uniqueness is the server's call)
function sbChecks(body) {
  const b = body || sbState.cur?.body || {};
  const res = b.resources || [];
  const forms = b.formulas || [];
  const comps = b.components || [];
  // labels are TO-DOs: the bar shows the first unmet one as "next: …"
  const checks = [
    { label: 'enter the schematic name', ok: !!(b.name || '').trim() },
    ...(sbState.nameTaken && (b.name || '').trim().toLowerCase() === sbState.nameTaken
      ? [{ label: `pick a different name — "${b.name.trim()}" already exists`, ok: false }] : []),
    { label: 'pick a category', ok: safeInt(b.category_id) > 0 },
    { label: 'add at least one resource slot or component', ok: res.length + comps.length > 0 },
    { label: 'attach at least one proof screenshot of the in-game schematic',
      ok: Array.isArray(b.screenshots) && b.screenshots.length > 0 },
  ];
  if (res.length) {
    checks.push({ label: 'give every resource slot a label, class and units',
      ok: res.every((r) => (r.desc || '').trim() && (r.code || '').trim() && safeInt(r.units) > 0) });
  }
  if (forms.length) {
    // 99 counts as complete: the game's thirds formulas (33/33/33, 66/33) never reach 100
    checks.push({ label: 'name every experimentation line and bring each to 100% (99 for thirds like 33/33/33)',
      ok: forms.every((f) => {
        const t = SB_STATS.reduce((a, s) => a + safeInt((f.weights || {})[s]), 0);
        return (f.name || '').trim() && (t === 100 || t === 99);
      }) });
  }
  if (comps.length) {
    // a draft-linked component is fine once THAT draft has been published —
    // the server swaps the link to the real schematic at submit time
    const published = (id) => sbState.drafts.some((d) => safeInt(d.id) === safeInt(id) && d.status === 'published');
    checks.push({ label: 'give every component a name and quantity (and submit linked drafts)',
      ok: comps.every((c) => (c.desc || '').trim() && safeInt(c.number) > 0 && (!c.draft_id || published(c.draft_id))) });
  }
  return checks;
}

function sbRenderProgress() {
  const bar = $('#sb-progress');
  if (!sbState.cur || sbState.cur.status === 'published') { bar.hidden = true; return; }
  bar.hidden = false;
  const checks = sbChecks();
  const done = checks.filter((c) => c.ok).length;
  const pct = Math.round(done / checks.length * 100);
  $('#sb-progfill').style.width = `${pct}%`;
  $('#sb-progfill').classList.toggle('ready', pct === 100);
  $('#sb-proglabel').textContent = pct === 100
    ? 'Ready to submit'
    : `${done} of ${checks.length} done — next: ${checks.find((c) => !c.ok).label}`;
  bar.title = checks.map((c) => `${c.ok ? '✓ done —' : '✗ to do —'} ${c.label}`).join('\n');
}

async function sbSave() {
  const c = sbState.cur;
  if (!c || c.status === 'published') return;
  sbState.dirty = false;
  let res;
  try {
    res = await apiFetch('POST', 'api/user_schematics.php',
      { data: { action: 'save', draft: { id: c.id || 0, body: c.body, parent_draft_id: c.parent_draft_id || 0 } } });
  } catch (e) { res = { ok: false, error: String(e) }; }
  if (res.ok && res.data) {
    c.id = safeInt(res.data.id) || c.id;
    $('#sb-savestate').textContent = 'draft saved';
  } else {
    $('#sb-savestate').textContent = 'save failed';
    toast(res.error || 'Saving the draft failed', false);
  }
}

// ---- list view ----

function sbShowView(view) {
  $('#sb-list-view').hidden = view !== 'list';
  $('#sb-edit-view').hidden = view !== 'edit';
}

function sbStatusChip(d) {
  if (d.status === 'published') return '<span class="sb-chip sb-chip-pub">published</span>';
  return '<span class="sb-chip">draft</span>';
}

function sbRenderList() {
  $('#sb-drafts').innerHTML = sbState.drafts.map((d) => {
    let prog = '';
    if (d.status !== 'published' && d.body) {
      const checks = sbChecks(d.body);
      const done = checks.filter((c) => c.ok).length;
      const pct = Math.round(done / checks.length * 100);
      prog = `<span class="sb-draftprog" title="${escapeHtml(checks.map((c) => `${c.ok ? '✓ done —' : '✗ to do —'} ${c.label}`).join('\n'))}">
        <span class="sb-progtrack sb-progtrack-mini"><span class="sb-progfill${pct === 100 ? ' ready' : ''}" style="width:${pct}%"></span></span>
        ${pct === 100 ? 'ready' : `${done}/${checks.length}`}</span>`;
    }
    return `
    <div class="sb-draftrow" data-sbopen="${d.id}">
      <div class="sb-draftmain">
        <b>${escapeHtml(d.name || 'Untitled schematic')}</b>
        ${sbStatusChip(d)}
        ${d.parent_draft_id ? '<span class="sb-chip">subcomponent</span>' : ''}
      </div>
      ${prog}
      <span class="sb-draftage">${fmtAgoTip(safeInt(d.updated))}</span>
      ${d.status === 'published'
        ? `<button class="btn btn-icon" data-sbview="${escapeHtml(String(d.schematic_id))}" title="Open the published schematic"><i class="fa-solid fa-scroll"></i></button>`
        : ''}
      <button class="btn btn-icon" data-sbdup="${d.id}" title="Duplicate — start a new draft from a copy (great for armor sets and other near-identical pieces; proof screenshots aren't copied)"><i class="fa-solid fa-clone"></i></button>
      <button class="btn btn-icon" data-sbdel="${d.id}" title="Delete this draft"><i class="fa-solid fa-trash-can"></i></button>
    </div>`;
  }).join('');
  const empty = $('#sb-list-empty');
  if (sbState.drafts.length) { empty.hidden = true; }
  else if (!empty.textContent.includes('deploy')) {
    empty.innerHTML = 'No drafts yet — <b>New Schematic</b> to start filling in a missing one. Drafts save as you type; come back any time.';
    empty.hidden = false;
  }
}

// ---- editor ----

// a line's weights as a plain object (keeps any stat keys already set on an array)
function sbWeightsObj(w) {
  return w && typeof w === 'object' ? (Array.isArray(w) ? Object.assign({}, w) : w) : {};
}

async function sbOpenDraft(id) {
  let cur = null;
  if (id) {
    const res = await apiFetch('GET', 'api/user_schematics.php', { params: { id } })
      .catch((e) => ({ ok: false, error: String(e) }));
    if (!res.ok || !res.data?.draft) { toast(res.error || 'Draft not found', false); return; }
    const d = res.data.draft;
    cur = { id: safeInt(d.id), status: d.status, parent_draft_id: safeInt(d.parent_draft_id) || null,
      schematic_id: safeInt(d.schematic_id) || null, body: { ...sbEmptyBody(), ...(d.body || {}) } };
    // older saves stored an empty weights map as [] — stat keys set on an array are
    // dropped by JSON.stringify, so the line saved as 0% while the badge read 100%
    (cur.body.formulas || []).forEach((f) => { f.weights = sbWeightsObj(f.weights); });
  } else {
    cur = { id: 0, status: 'draft', parent_draft_id: null, schematic_id: null, body: sbEmptyBody() };
  }
  sbState.cur = cur;
  sbState.fixPicking = false; // transient pick-a-target state never survives a draft switch
  sbShowView('edit');
  sbRenderEditor();
}

function sbCatOptions(sel) {
  const byParent = {};
  sbState.cats.forEach((c) => { (byParent[c.parent] = byParent[c.parent] || []).push(c); });
  return '<option value="">Pick a category…</option>' + Object.keys(byParent).sort().map((p) =>
    `<optgroup label="${escapeHtml(p)}">${byParent[p].map((c) =>
      `<option value="${c.category_id}"${safeInt(sel) === safeInt(c.category_id) ? ' selected' : ''}>${escapeHtml(c.description)}</option>`).join('')}</optgroup>`).join('');
}

function sbRenderEditor() {
  const c = sbState.cur;
  const b = c.body;
  const locked = c.status === 'published';
  $('#sb-edit-title').textContent = b.name || 'New schematic';
  $('#sb-savestate').textContent = locked ? 'published — read-only' : (c.id ? 'draft saved' : 'not saved yet');
  $('#sb-submit').hidden = locked;
  $('#sb-verify-note').hidden = !locked;
  if (locked) {
    $('#sb-verify-note').innerHTML = `Published as an unverified schematic — it becomes fully verified once ${sbState.verifyVotes} other app users confirm it.`;
  }
  sbRenderFixChip(b);
  $('#sb-f-name').value = b.name || '';
  $('#sb-f-category').innerHTML = sbCatOptions(b.category_id);
  $('#sb-f-desc').value = b.description || '';
  $('#sb-f-quality').value = b.quality || 'std';
  $('#sb-f-size').value = b.size || 1;
  $('#sb-f-type').value = b.type || 'Learned';
  $('#sb-f-crate').value = b.crate_size || 0;
  $('#sb-f-manuf').checked = b.manufactured !== false && b.manufactured !== 'no';
  sbSyncExp();
  sbRenderResources();
  sbRenderFormulas();
  sbRenderComponents();
  sbRenderModelPick();
  sbRenderShots();
  sbRenderProgress();
  // buttons included: the class-picker combobox and row-delete ✕s are
  // <button>s and must lock down with everything else on published drafts
  document.querySelectorAll('#sb-edit-view input, #sb-edit-view select, #sb-edit-view textarea, #sb-edit-view button')
    .forEach((el) => { el.disabled = locked && el.id !== 'sb-back'; });
}

function sbRenderResources() {
  const b = sbState.cur.body;
  $('#sb-resources').innerHTML = (b.resources || []).map((r, i) => `
    <div class="sb-row" data-sbres="${i}">
      <input class="form-control filter-input sb-desc" data-rf="desc" value="${escapeHtml(r.desc || '')}" placeholder="Slot label (e.g. 1st Mash)" spellcheck="false">
      <input class="form-control filter-input sb-units" data-rf="units" type="number" min="1" value="${safeInt(r.units) || ''}" placeholder="units" title="How many units this slot takes">
      <span class="sb-of">of</span>
      <div class="cselect sb-classsel" data-rclass="${i}">
        <button type="button" class="cselect-btn" title="${r.code ? `class code: ${escapeHtml(r.code)}` : 'Pick the resource class'}">
          <span class="${r.code ? '' : 'stat_off'}">${escapeHtml(r.resourceName || 'Pick resource class…')}</span><i class="fa-solid fa-caret-down"></i>
        </button>
        <!-- own class ONLY: borrowing .al-class-menu made the alerts page's
             click-away closer grab this menu and shut it on every click -->
        <div class="cselect-menu sb-class-menu" hidden>
          <div class="cselect-search"><input type="text" class="form-control filter-input sb-classfilter"
               placeholder="Type to filter — e.g. gravitonic" autocomplete="off" spellcheck="false"></div>
          <div class="sb-classopts"></div>
        </div>
      </div>
      <button class="btn btn-icon" data-rdel="${i}" title="Remove slot"><i class="fa-solid fa-xmark"></i></button>
    </div>`).join('');
}

function sbRenderClassOpts(box, query = '') {
  const q = query.trim().toLowerCase();
  // filtered: exact name first, then starts-with, then the rest — Enter picks the top row
  const rank = (n) => { const d = n.desc.toLowerCase(); return d === q ? 0 : d.startsWith(q) ? 1 : 2; };
  const rows = q
    ? sbState.classNodes.filter((n) => n.desc.toLowerCase().includes(q))
        .map((n, i) => ({ n, i, r: rank(n) })).sort((a, b) => a.r - b.r || a.i - b.i)
        .map((x) => x.n).slice(0, 200)
    : sbState.classNodes;
  box.innerHTML = rows.map((n) =>
    `<div class="mysd-opt sb-classopt" data-code="${escapeHtml(n.code)}" data-desc="${escapeHtml(n.desc)}">${q ? '' : '&nbsp; '.repeat(n.depth)}${escapeHtml(n.desc)}${q && n.parent ? `<span class="sb-classpar">in ${escapeHtml(n.parent)}</span>` : ''}</div>`
  ).join('') || '<div class="mysd-opt-none">No classes match.</div>';
}

function sbCloseClassMenus() {
  document.querySelectorAll('.sb-classsel .cselect-menu').forEach((m) => { m.hidden = true; });
}

// "benefits from experimenting": follows the experimentation lines until the
// submitter ticks it themselves (then exp_benefit is explicit and wins on the server)
function sbSyncExp() {
  const b = sbState.cur && sbState.cur.body; const el = $('#sb-f-exp');
  if (!b || !el) return;
  el.checked = typeof b.exp_benefit === 'boolean' ? b.exp_benefit : (b.formulas || []).length > 0;
}
function sbRenderFormulas() {
  sbSyncExp();
  const b = sbState.cur.body;
  $('#sb-formulas').innerHTML = (b.formulas || []).map((f, i) => {
    const w = f.weights || {};
    const total = SB_STATS.reduce((a, s) => a + safeInt(w[s]), 0);
    return `<div class="sb-frow" data-sbform="${i}">
      <div class="sb-row">
        <input class="form-control filter-input sb-fname" data-ff="name" value="${escapeHtml(f.name || '')}"
               placeholder="What it affects (e.g. Min/Max Damage)" spellcheck="false">
        <span class="sb-ftotal ${total === 100 || total === 99 ? 'ok' : 'bad'}" title="Weights must total 100% — or 99% for the game's thirds formulas (33/33/33, 66/33)">${total}%</span>
        <button class="btn btn-icon" data-fdel="${i}" title="Remove line"><i class="fa-solid fa-xmark"></i></button>
      </div>
      <div class="sb-stats">${SB_STATS.map((s) => `
        <label class="sb-stat"><span>${s}</span>
          <input type="number" min="0" max="100" data-fw="${s}" value="${safeInt(w[s]) || ''}"></label>`).join('')}
      </div>
      <div class="sb-fdup" hidden></div>
    </div>`;
  }).join('');
  sbRenderFormulaDups();
}

// the stat mix a line ranks resources by ('' until it adds up), e.g. "CD33 OQ66"
function sbFormulaMix(f) {
  const w = (f && f.weights) || {};
  const total = SB_STATS.reduce((a, s) => a + safeInt(w[s]), 0);
  if (total !== 100 && total !== 99) return '';
  return SB_STATS.filter((s) => safeInt(w[s]) > 0).map((s) => `${s}${safeInt(w[s])}`).join(' ');
}
// two lines with the same mix rank exactly the same spawns: flag the later one and offer
// to merge it into the first (e.g. Min/Max Damage and Force Power Cost, both OQ 66 / CD 33
// — snickerfritz / Eponine on Bastila's Justice). Updated in place while typing.
function sbRenderFormulaDups() {
  const forms = sbState.cur?.body?.formulas || [];
  const seen = new Map();
  $('#sb-formulas').querySelectorAll('[data-sbform]').forEach((row) => {
    const i = safeInt(row.dataset.sbform);
    const mix = sbFormulaMix(forms[i]);
    const slot = row.querySelector('.sb-fdup');
    const first = mix ? seen.get(mix) : undefined;
    if (mix && first === undefined) seen.set(mix, i);
    if (!slot) return;
    if (first === undefined) { slot.hidden = true; slot.innerHTML = ''; return; }
    const other = (forms[first].name || '').trim() || `line ${first + 1}`;
    slot.hidden = false;
    slot.innerHTML = `<i class="fa-solid fa-triangle-exclamation"></i>
      <span>Same stat mix as <b>${escapeHtml(other)}</b>, so it ranks the same spawns.</span>
      <button type="button" class="btn btn-sm btn-outline-secondary" data-fmerge="${i}" data-finto="${first}"
              title="Make them one line, named for both">Merge into it</button>`;
  });
}

function sbRenderComponents() {
  const b = sbState.cur.body;
  $('#sb-components').innerHTML = (b.components || []).map((cp, i) => `
    <div class="sb-comprow" data-sbcomp="${i}">
      <div class="sb-row">
        <span class="sb-complink">${cp.schematic_id
          ? `<i class="fa-solid fa-scroll" title="Linked to schematic #${cp.schematic_id}"></i>`
          : cp.category_id
            ? '<i class="fa-solid fa-layer-group" title="Category slot — any matching schematic fits"></i>'
            : cp.draft_id
              ? '<i class="fa-solid fa-pen-ruler" title="Linked to one of your drafts — submit it before this one"></i>'
              : '<i class="fa-solid fa-box-open stat_off" title="Looted / unlinked component"></i>'}</span>
        <input class="form-control filter-input sb-units" data-cf="number" type="number" min="1" value="${safeInt(cp.number) || ''}" placeholder="qty" title="How many of this component the schematic takes">
        <span class="sb-of">×</span>
        <input class="form-control filter-input sb-desc" data-cf="desc" value="${escapeHtml(cp.desc || '')}"
               placeholder="Component name — type to search schematics" spellcheck="false" autocomplete="off">
        <label class="sb-flag" title="Tick when the game says &quot;Requires N similar …&quot;; leave it off for &quot;Requires N identical …&quot;"><input type="checkbox" data-cf="similar" ${cp.similar ? 'checked' : ''}>similar</label>
        <label class="sb-flag" title="Optional slot"><input type="checkbox" data-cf="optional" ${cp.optional ? 'checked' : ''}>opt</label>
        <label class="sb-flag" title="Looted item, not crafted"><input type="checkbox" data-cf="looted" ${cp.looted ? 'checked' : ''}>loot</label>
        <button class="btn btn-icon" data-cdel="${i}" title="Remove component"><i class="fa-solid fa-xmark"></i></button>
      </div>
      <div class="sb-compsearch mysd-opts" data-cres="${i}" hidden></div>
    </div>`).join('');
}

// ---- "fixes an existing schematic": link + prefill --------------------------
// Bad old schematics were getting parallel "(Corrected)" duplicates; a linked
// fix instead REPLACES the original in place once the community verifies it.

function sbRenderFixChip(b) {
  const linked = safeInt(b.fixes_id) > 0;
  // fix mode WITHOUT a target yet = the whole editor waits: pick the
  // schematic first, everything else appears prefilled from it
  const picking = !!sbState.fixPicking && !linked;
  $('#sb-fix-chip').hidden = !linked;
  $('#sb-mode-new').classList.toggle('active', !linked && !picking);
  $('#sb-mode-fix').classList.toggle('active', linked || picking);
  $('#sb-fix-search').hidden = !picking;
  $('#sb-fix-results').hidden = true;
  $('#sb-editor-body').hidden = picking;
  if (linked) $('#sb-fix-name').textContent = b.fixes_name || `#${b.fixes_id}`;
  // a correction says what it fixes (required on submit) — reviewers read it first
  const note = $('#sb-fix-note');
  note.hidden = !linked;
  if (note.value !== (b.fix_note || '')) note.value = b.fix_note || '';
}

// map an existing schematic's payload into a draft body — the submitter edits
// what's wrong instead of retyping the whole recipe
async function sbPrefillFromFix(fid, name) {
  const b = sbState.cur.body;
  b.fixes_id = safeInt(fid);
  b.fixes_name = name;
  const empty = !(b.name || '').trim() && !(b.resources || []).length && !(b.components || []).length;
  if (empty) {
    let res;
    try { res = await api().get_schematic(fid); } catch (_) { res = null; }
    const p = res && res.ok && res.data ? (res.data.schematic || res.data) : null;
    if (p && p.schematicName) {
      b.name = p.schematicName;
      b.description = p.schematicDescription || '';
      b.quality = String(p.schematicQuality || 'std').toLowerCase() === 'hq' ? 'hq' : 'std';
      b.size = safeInt(p.schematicSize) || 1;
      b.type = String(p.schematicType || 'Learned');
      b.crate_size = safeInt(p.crateSize);
      b.manufactured = String(p.manufactured) === 'yes' || !!b.crate_size;
      // a correction starts from the page's current badge, so it carries over unless changed
      if (p.expBenefit !== undefined && p.expBenefit !== null) b.exp_benefit = safeInt(p.expBenefit) === 1;
      // match the profession too — "Container", "Item", "Repair Tool"… now live
      // under several professions (#73), and the first by name could be the wrong one
      const cats = sbState.cats || [];
      const cat = cats.find((c) => c.description === p.schematicCategory && c.parent === p.schematicCategoryParent)
        || cats.find((c) => c.description === p.schematicCategory);
      if (cat) b.category_id = safeInt(cat.category_id);
      b.resources = (p.resourcesNeeded || []).map((r) => ({
        desc: r.desc || '', code: String(r.id || ''), resourceName: r.resourceName || '',
        units: safeInt(r.units) })).filter((r) => r.units > 0);
      b.formulas = (p.formula || []).map((f) => {
        const wl = mysParseWeights(f.formulaDescription) || {};
        const weights = {};
        Object.entries(wl).forEach(([k, v]) => { weights[k.toUpperCase()] = v; });
        return { name: String(f.formulaDescription || '').replace(/\s*[A-Z]{2}=\d+%?/g, '').trim(), weights };
      }).filter((f) => Object.keys(f.weights).length);
      b.components = (p.componentTypes || []).map((c) => ({
        desc: c.desc || '', number: safeInt(c.number),
        ...(c.type === 'schematic' ? { schematic_id: safeInt(c.id) } : {}),
        ...(c.type === 'category' && safeInt(c.id) ? { category_id: safeInt(c.id) } : {}),
        similar: c.similar === 'yes', optional: c.optional === 'yes', looted: c.looted === 'yes',
      })).filter((c) => c.number > 0);
      toast('Prefilled from the existing schematic — change what\'s wrong, attach proof, submit');
    }
  }
  sbMarkDirty();
  sbRenderEditor();
}

// "Fix & take over" from a flagged community schematic's detail page: open the
// builder on a fresh draft, prefilled from this schematic as a fix. Submitting it
// applies immediately (server-side, rep-gated) and re-attributes it to the fixer.
async function sbStartFixTakeover(schematicId, name) {
  await sbLoadMeta();         // categories, for the prefill mapping
  await sbOpenDraft(0);       // fresh draft → edit view (sets sbState.cur)
  await sbPrefillFromFix(schematicId, name || '');
  // Carry over the original submitter's proof screenshots — a takeover is data
  // cleanup, not a fresh submission, so the reviewer shouldn't have to re-shoot
  // (they can still remove/replace them). Requested by snickerfritz.
  try {
    const st = await apiFetch('GET', 'api/user_schematics.php', { params: { action: 'status', schematic_id: schematicId } });
    const shots = (st && st.ok && st.data && Array.isArray(st.data.screenshots)) ? st.data.screenshots : [];
    if (shots.length && sbState.cur && !(sbState.cur.body.screenshots || []).length) {
      sbState.cur.body.screenshots = shots.slice();
      sbMarkDirty();
      sbRenderEditor();
    }
  } catch (_) { /* reviewer can still attach their own */ }
  showPage('schembuilder');   // sbState.cur is set, so the loader won't bounce to the list
  toast('Opened with the original proof — fix the flagged issues, then Submit to take it over');
}

// ---- appearance: associate an existing item's 3D model ----------------------
// Searches only items that HAVE models (schState.modelIds via schematics.js);
// publishing symlinks the donor's .glb at this schematic's id server-side.

function sbRenderModelPick() {
  const b = sbState.cur?.body || {};
  const prev = $('#sb-model-preview');
  $('#sb-model-clear').hidden = !b.model_from;
  if (!b.model_from) {
    prev.hidden = true;
    prev.innerHTML = '';
    $('#sb-model-search').value = '';
    return;
  }
  $('#sb-model-search').value = b.model_from_name || `#${b.model_from}`;
  if (typeof schEnsureModelLib === 'function') schEnsureModelLib();
  prev.hidden = false;
  prev.innerHTML = `<swg-creature src="https://swgtracker.com/items/${safeInt(b.model_from)}.glb"
    no-picker auto-rotate fit="0.92"></swg-creature>`;
}

async function sbModelSearch(q) {
  const box = $('#sb-model-results');
  if (!q || q.length < 2) { box.hidden = true; return; }
  if (typeof schLoadModelIds === 'function' && !schState.modelIds) await schLoadModelIds();
  let res;
  try { res = await api().search_schematics({ search: q, page: 1 }); }
  catch (_) { res = null; }
  const rows = ((res && res.ok && res.data && res.data.results) || [])
    .filter((s) => schState.modelIds?.has(String(s.id))).slice(0, 6);
  if (typeof schEnsureModelLib === 'function' && rows.length) schEnsureModelLib();
  // every suggestion carries its own mini spinning model — no blind picks
  box.innerHTML = rows.length ? rows.map((s) =>
    `<div class="mysd-opt sb-modelopt" data-modelpick="${s.id}" data-name="${escapeHtml(s.name)}">
       <swg-creature class="sb-model-thumb" src="https://swgtracker.com/items/${s.id}.glb"
         no-picker auto-rotate fit="0.92"></swg-creature>
       <span class="sb-modelopt-name">${escapeHtml(s.name)}</span>
       <span class="mysd-opt-meta">${escapeHtml(s.parent || '')}</span></div>`).join('')
    : '<div class="mysd-opt-none">No modeled items match — leave it blank, a model can be exported later.</div>';
  box.hidden = false;
}

// ---- proof screenshots (required for submit; reviewers verify from these) ----

function sbRenderShots() {
  const shots = sbState.cur?.body?.screenshots || [];
  $('#sb-shots').innerHTML = shots.map((u) => `
    <span class="sb-shot">
      <img src="https://swgtracker.com${escapeHtml(u)}" loading="lazy" data-shotview="${escapeHtml(u)}" title="Click to view full size">
      <button class="btn btn-icon sb-shot-x" data-shotdel="${escapeHtml(u)}" title="Remove"><i class="fa-solid fa-xmark"></i></button>
    </span>`).join('');
}

// downscale to ≤1600px JPEG client-side — game screenshots are huge and the
// server caps uploads at 8MB
function sbShrinkImage(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, 1600 / Math.max(img.width, img.height));
      const cv = document.createElement('canvas');
      cv.width = Math.round(img.width * scale);
      cv.height = Math.round(img.height * scale);
      cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
      resolve(cv.toDataURL('image/jpeg', 0.85));
      URL.revokeObjectURL(img.src);
    };
    img.onerror = () => reject(new Error('unreadable image'));
    img.src = URL.createObjectURL(file);
  });
}

async function sbUploadShots(files) {
  const c = sbState.cur;
  if (!c) return;
  if (!c.id) await sbSave(); // the upload needs a draft id
  for (const f of files) {
    let dataUrl;
    try { dataUrl = await sbShrinkImage(f); }
    catch (_) { toast(`${f.name} isn't a readable image`, false); continue; }
    let res;
    try {
      res = await apiFetch('POST', 'api/user_schematics.php',
        { data: { action: 'shot_add', id: c.id, image: dataUrl } });
    } catch (e) { res = { ok: false, error: String(e) }; }
    if (!res.ok) { toast(res.error || `Uploading ${f.name} failed`, false); continue; }
    c.body.screenshots = res.data.screenshots || [];
  }
  sbRenderShots();
  sbRenderProgress();
}

// proof-screenshot viewer used by both the builder and the verify bar.
// Floating windows, not a modal lightbox (snickerfritz): drag by the title
// bar, resize by the corner, open as many as you need — so a reviewer can
// park the recipe shots NEXT TO the schematic details and compare directly.
let sbShotWinCount = 0;
let sbShotZ = 900;
function sbShotRaise(win) { win.style.zIndex = String(++sbShotZ); }
function sbShowShot(url) {
  // clicking the same shot again just brings its window forward
  const existing = [...document.querySelectorAll('.sb-shotwin')].find((w) => w.dataset.shot === url);
  if (existing) { sbShotRaise(existing); return; }
  const win = document.createElement('div');
  win.className = 'sb-shotwin';
  win.dataset.shot = url;
  const n = sbShotWinCount++;
  win.style.right = `${24 + (n % 3) * 36}px`;
  win.style.top = `${72 + (n % 3) * 36}px`;
  win.innerHTML = `
    <div class="sb-shotwin-bar"><i class="fa-solid fa-image"></i> Proof screenshot
      <span class="sb-shotwin-hint">drag to move · corner to resize</span>
      <button class="btn btn-icon" data-shotext title="Open in your browser — a real window you can drag to another monitor"><i class="fa-solid fa-arrow-up-right-from-square"></i></button>
      <button class="btn btn-icon" data-shotclose title="Close (Esc closes the front one)"><i class="fa-solid fa-xmark"></i></button></div>
    <div class="sb-shotwin-body"><img src="https://swgtracker.com${escapeHtml(url)}"></div>`;
  win.addEventListener('pointerdown', () => sbShotRaise(win));
  win.querySelector('[data-shotclose]').addEventListener('click', () => win.remove());
  win.querySelector('[data-shotext]').addEventListener('click', () => {
    try { api().open_external(`https://swgtracker.com${url}`); } catch (_) { /* bridge missing — button just no-ops */ }
  });
  const bar = win.querySelector('.sb-shotwin-bar');
  bar.addEventListener('pointerdown', (e) => {
    if (e.target.closest('[data-shotclose]')) return;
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
  sbShotRaise(win);
}

// component name search — link an existing schematic, or spawn a child draft
async function sbCompSearch(idx, q) {
  const box = document.querySelector(`[data-cres="${idx}"]`);
  if (!box) return;
  if (!q || q.length < 2) { box.hidden = true; return; }
  // anchor the panel under the name input (qty sits left of it now)
  const inp = box.closest('.sb-comprow')?.querySelector('[data-cf="desc"]');
  if (inp) {
    box.style.left = `${inp.offsetLeft}px`;
    box.style.width = `${inp.offsetWidth}px`;
  }
  let res;
  try { res = await api().search_schematics({ search: q, page: 1 }); }
  catch (_) { res = null; }
  // your own drafts lead the list: an in-progress subcomponent is linkable
  // right away (submit stays blocked until IT is submitted); a published one
  // links straight to its schematic
  const ql = q.toLowerCase();
  const mine = sbState.drafts.filter((d) =>
    d.id !== sbState.cur?.id && (d.name || '').toLowerCase().includes(ql)).slice(0, 5);
  const mineHtml = mine.map((d) => d.status === 'published'
    ? `<div class="mysd-opt" data-clink="${d.schematic_id}" data-cname="${escapeHtml(d.name)}">${escapeHtml(d.name)}
         <span class="mysd-opt-meta sb-mine-meta">yours — published</span></div>`
    : `<div class="mysd-opt" data-cdraft="${d.id}" data-cname="${escapeHtml(d.name)}"
         title="Link your in-progress draft — this schematic can't be submitted until that one is">${escapeHtml(d.name)}
         <span class="mysd-opt-meta sb-mine-meta"><i class="fa-solid fa-pen-ruler"></i> your draft — in progress</span></div>`).join('');
  const mineNames = new Set(mine.map((d) => (d.name || '').toLowerCase()));
  const rows = ((res && res.ok && res.data && (res.data.results || res.data.schematics)) || [])
    .filter((s) => !mineNames.has((s.name || '').toLowerCase())).slice(0, 8);
  // real game category slots ("Armor Core — any matching schematic fits"),
  // aggregated server-side from existing schematics. The game reuses one
  // display name across DIFFERENT ids with different contents (battle vs
  // assault vs recon cores) — so entries stay separate, each showing its
  // matching schematics, and only true duplicates (same name AND contents)
  // collapse. Match on the category name OR anything inside it.
  const ccatSeen = new Set();
  const ccats = (sbState.compCats || []).filter((cc) => {
    if (!safeInt(cc.n)) return false;
    const pv = (cc.preview || []).join(', ');
    const key = `${cc.name}|${pv}`;
    if (ccatSeen.has(key)) return false;
    if (!(cc.name || '').toLowerCase().includes(ql) && !pv.toLowerCase().includes(ql)) return false;
    ccatSeen.add(key);
    return true;
  }).slice(0, 5);
  const ccatHtml = ccats.map((cc) => {
    const pv = (cc.preview || []).join(', ') + (cc.n > (cc.preview || []).length ? ', …' : '');
    return `<div class="mysd-opt sb-ccat-opt" data-ccat="${cc.id}" data-cname="${escapeHtml(cc.name)}"
       title="A category slot — the crafter can use ANY of its ${cc.n} matching schematics: ${escapeHtml(pv)}">
       <span class="sb-ccat-name"><i class="fa-solid fa-layer-group"></i> ${escapeHtml(cc.name)}</span>
       <span class="mysd-opt-meta sb-ccat-preview">${escapeHtml(pv)}</span></div>`;
  }).join('');
  box.innerHTML = ccatHtml + mineHtml + rows.map((s) =>
    `<div class="mysd-opt" data-clink="${s.id}" data-cname="${escapeHtml(s.name)}">${escapeHtml(s.name)}
       <span class="mysd-opt-meta">${escapeHtml(s.parent || '')}</span></div>`).join('')
    + `<div class="mysd-opt sb-newcomp" data-cnew="${idx}"><i class="fa-solid fa-plus"></i> Not in the system — create “${escapeHtml(q)}” as a new draft</div>`;
  box.hidden = false;
}

// create a linked subcomponent draft and jump into it (parent saves first)
async function sbSpawnChild(idx, name) {
  const parent = sbState.cur;
  parent.body.components[idx].desc = name;
  await sbSave();
  let res;
  try {
    res = await apiFetch('POST', 'api/user_schematics.php',
      { data: { action: 'save', draft: { id: 0, parent_draft_id: parent.id, body: { ...sbEmptyBody(), name } } } });
  } catch (e) { res = { ok: false, error: String(e) }; }
  if (!res.ok) { toast(res.error || 'Creating the subcomponent draft failed', false); return; }
  parent.body.components[idx].draft_id = safeInt(res.data.id);
  delete parent.body.components[idx].schematic_id;
  await sbSave();
  toast(`Subcomponent draft created — build it, submit it, then come back to ${parent.body.name || 'the parent'}`);
  await sbLoadDrafts();
  sbOpenDraft(safeInt(res.data.id));
}

// placeholder text people type when a schematic has no description — the site saves these as blank
// (api/user_schematics.php usq_blank_desc); keep the two lists in step
const SB_BLANK_DESC = /^(n\/?a|n\.a\.?|none|no description|nil|null|empty|blank|tbd|-+|\.+|\?+)$/i;

async function sbSubmit() {
  const c = sbState.cur;
  if (!c || !c.id) { toast('Nothing to submit yet', false); return; }
  if (sbState.dirty) await sbSave();
  $('#sb-errors').hidden = true;
  // a blank description is allowed (some items have none in game) — ask, so it isn't just forgotten.
  // "N/A", "none", "-" and the like count as blank: the site stores those as no description
  const desc = String(c.body?.description || '').trim();
  if (!desc || SB_BLANK_DESC.test(desc)) {
    const ok = await confirmDialog({ title: 'Submit with no description?',
      message: (desc ? `"${desc}" will be saved as no description. ` : '')
        + 'That\'s fine when the in-game schematic has none — many items don\'t. If it does have one, go back and paste its text in.',
      confirmLabel: 'Submit without one', icon: 'fa-paper-plane' });
    if (!ok) { $('#sb-f-desc')?.focus(); return; }
  }
  let res;
  try { res = await apiFetch('POST', 'api/user_schematics.php', { data: { action: 'submit', id: c.id } }); }
  catch (e) { res = { ok: false, error: String(e) }; }
  if (res.ok && res.data?.status === 'inherited') {
    // fix-&-take-over applied in place: jump to the schematic that lives on
    c.status = 'published';
    c.schematic_id = safeInt(res.data.schematic_id);
    toast('Taken over! Your corrected recipe is live and re-verifying — others confirm it from here');
    sbLoadDrafts();
    openSchematicPage(String(res.data.schematic_id));
    return;
  }
  if (res.ok && res.data?.status === 'published') {
    c.status = 'published';
    c.schematic_id = safeInt(res.data.schematic_id);
    toast(`Published! It's live as an unverified schematic — ${sbState.verifyVotes} confirmations make it official`);
    sbRenderEditor();
    sbLoadDrafts();
    return;
  }
  const errs = res.data?.errors || (res.error ? [res.error] : ['Submit failed']);
  $('#sb-errors').innerHTML = '<b>Not quite ready:</b><ul>' + errs.map((e) => `<li>${escapeHtml(e)}</li>`).join('') + '</ul>';
  $('#sb-errors').hidden = false;
  $('#sb-errors').scrollIntoView({ behavior: 'smooth', block: 'center' });
}

// ---- verification bar on the schematic detail page ----
// schematics.js calls this after rendering a detail payload; community
// schematics get the unverified/verified badge and the Confirm button.

// a correction waiting for confirmations — on game AND verified community
// schematics alike (game patches change recipes; they get revised over time)
// what a correction says it fixes (required on submit; older ones have none)
function sbFixNoteHtml(note) {
  return note
    ? `<div class="sb-vb-note"><i class="fa-solid fa-wrench"></i> What it fixes: “${escapeHtml(note)}”</div>`
    : '<div class="sb-vb-note stat_off">No note on what it fixes — check the proof against the original</div>';
}

// the submitter's note on an unverified submission — theirs to add / edit right on
// the schematic page (api action=note); everyone else just reads it. On a correction
// the same line carries the diff summary (sbFixDiffNote fills .sb-vb-diff)
function sbNoteBlock(st) {
  const note = st.note || (st.fixes && st.fixes.note) || '';
  const quote = note ? `<span class="sb-vb-notelabel">${st.fixes ? 'Fixes' : 'Note'}:</span> “${escapeHtml(note)}”` : '';
  const diff = ''; // the change count lives on the meta line (sbFixDiffNote)
  if (!st.mine) {
    return note || st.fixes
      ? `<div class="sb-vb-note">${quote || '<span class="stat_off">No note — check the proof against the original</span>'}${diff}</div>` : '';
  }
  return `<div id="scd-note-view" class="sb-vb-note">${quote
      || `<span class="stat_off">${st.fixes ? 'Say what this fixes so reviewers know what to check' : 'Add a note for reviewers — what to check, anything the proof doesn’t show'}</span>`}
      <a role="button" id="scd-note-edit" class="sb-vb-noteedit"><i class="fa-solid fa-pen"></i> ${note ? 'Edit' : 'Add note'}</a>${diff}</div>
    <div id="scd-noteform" class="sb-flagform" hidden>
      <input id="scd-note-input" class="filter-input" maxlength="300" value="${escapeHtml(note)}"
        placeholder="${st.fixes ? 'What does this fix? e.g. Reactive Gas is 45 units, not 40' : 'A note for reviewers — e.g. drops from the Krayt quest, proof is page 2'}">
      <button id="scd-note-cancel" class="btn btn-sm btn-outline-secondary">Cancel</button>
      <button id="scd-note-save" class="btn btn-sm btn-accent"><i class="fa-solid fa-check"></i> Save note</button>
    </div>`;
}

function sbPendingFixBar(bar, pf) {
  bar.innerHTML = `<div class="sb-vb-info">
      <div class="sb-vb-title"><i class="fa-solid fa-wrench"></i> Community correction under review
        <span class="sb-vb-chip">${pf.votes} of ${pf.needed}</span></div>
      <div class="sb-vb-sub">${escapeHtml(pf.by)} submitted a fix for this schematic — review it against the game and confirm if it's right</div>
      ${sbFixNoteHtml(pf.note)}
    </div>
    <div class="sb-vb-actions">
      <button class="btn btn-sm btn-outline-secondary" data-openfix="${pf.id}"
        data-fixname="${escapeHtml(pf.name)}"><i class="fa-solid fa-arrow-right"></i> Review the fix</button>
    </div>`;
  bar.className = 'sb-verifybar scd-community-full';
  bar.hidden = false;
}

// "Suggest a correction" from any settled schematic's page (game, community
// approved, already corrected): a fresh draft prefilled from the current
// recipe — change what the game changed, attach new proof, submit
async function sbStartCorrection(schematicId, name) {
  await sbLoadMeta();
  await sbOpenDraft(0);
  await sbPrefillFromFix(schematicId, name || '');
  showPage('schembuilder');
  toast('Prefilled from the current recipe — change what the game changed, attach a screenshot of the in-game schematic, then Submit');
}

async function sbRenderVerifyBar(schematicId, isCommunity) {
  const bar = $('#scd-community');
  if (!bar) return;
  bar.hidden = true;
  bar.removeAttribute('title'); // the corrected line's hover must not follow you to the next schematic
  const correct = $('#scd-correct');
  if (correct) correct.hidden = true;
  let res;
  try {
    res = await apiFetch('GET', 'api/user_schematics.php',
      { params: { action: 'status', schematic_id: schematicId } });
  } catch (_) { return; }
  const st = res.ok && res.data;
  if (!st) return;
  bar.dataset.sid = String(schematicId);
  // a correction, once verified, is folded into the schematic it fixes and goes away —
  // remember where to land (approve / the last confirmation)
  bar.dataset.fixes = st.fixes ? String(st.fixes.id) : '';
  bar.dataset.fixname = st.fixes ? st.fixes.name : '';
  // settled schematics take corrections; an unverified one is flagged/fixed in its own bar,
  // and while a correction is under review the bar sends people to review that one
  // (pre-CU schematics carry no recipe data to prefill, so they don't offer it)
  if (correct) correct.hidden = (st.community && !st.verified) || !!st.pending_fix || !scdState.schematic?.schematicCategory;
  if (!st.community) {
    // not a community submission — but a CORRECTION may be under review for
    // it, or a verified one may have already taken it over
    if (st.pending_fix) {
      sbPendingFixBar(bar, st.pending_fix);
    } else if (st.community_fixed) {
      // the same quiet green line as "Community approved" (and the website), not a boxed banner
      bar.innerHTML = `<i class="fa-solid fa-wrench"></i><span class="sb-slim-title">Community-corrected</span><span class="sb-slim-credit">· the original data was wrong — corrected and verified by fellow crafters</span>`;
      bar.title = 'The original data was wrong — this recipe was corrected and verified by fellow crafters';
      bar.className = 'sb-verifybar sb-verified sb-verified-slim scd-community-full';
      bar.hidden = false;
    }
    return;
  }
  if (st.verified && st.pending_fix) {
    sbPendingFixBar(bar, st.pending_fix);
  } else if (st.verified) {
    // one quiet line: a green shield, the word, and the credit (the boxed two-liner read as a banner — Dustin)
    bar.innerHTML = `<i class="fa-solid fa-shield-halved"></i><span class="sb-slim-title">Community approved</span>${st.submitter
      ? `<span class="sb-slim-credit">· ${st.inherited_from ? `originally by ${escapeHtml(st.inherited_from)}, corrected by ${escapeHtml(st.submitter)}` : `submitted by ${escapeHtml(st.submitter)}`}</span>` : ''}`;
    bar.className = 'sb-verifybar sb-verified sb-verified-slim scd-community-full';
  } else {
    // no tracking an unvetted recipe — Add to My Schematics unlocks at verified
    const mys = $('#scd-mys');
    if (mys) {
      mys.hidden = true;
    }
    // keep the full-width/margin class; the rail takes the list's kind colour (blue fix / purple missing)
    bar.className = `sb-verifybar scd-community-full${st.fixes ? '' : ' sb-missing'}`;
    // hoverable zoom affordance on each proof thumb — clearly clickable
    const shots = (st.screenshots || []).map((u) =>
      `<span class="sb-shotthumb" data-shotview="${escapeHtml(u)}"
            title="In-game proof — click to open in a movable window and compare side-by-side">
         <img src="https://swgtracker.com${escapeHtml(u)}" loading="lazy">
         <i class="fa-solid fa-magnifying-glass-plus"></i></span>`).join('');
    // three fixed columns — shots | two-line info | actions (never wrap) —
    // with the flag form/notes as full-width rows underneath
    const state = st.mine ? '' // "yours" lives in the sub-line, not a chip
      : st.voted ? '<span class="sb-vb-state ok"><i class="fa-solid fa-check"></i> confirmed by you</span>' : '';
    const actions = state + (st.mine
      ? `<button id="scd-retract" class="btn btn-sm btn-outline-secondary" data-sid="${schematicId}"
            title="Pull it back — it leaves the site and search everywhere, and your draft (if kept) reopens for editing"><i class="fa-solid fa-rotate-left"></i> Retract</button>`
      : st.voted ? `<button id="scd-unconfirm" class="btn btn-sm btn-outline-secondary"
              title="Take back your confirmation — only possible while it's still unverified"><i class="fa-solid fa-rotate-left"></i> Undo</button>`
      : `<button id="scd-confirm" class="btn btn-sm btn-outline-secondary"
             title="Check the proof screenshots against the details below, then confirm."><i class="fa-solid fa-check"></i> Confirm accurate</button>`)
      + (!st.mine && !st.flagged ? `<button id="scd-flag" class="btn btn-sm btn-outline-secondary"
             title="Something's wrong with this schematic? Flag it and say what needs fixing — the submitter sees your note."><i class="fa-solid fa-flag"></i> Flag as incorrect</button>`
        : '')
      // a rep-gated reviewer can fix the flagged issues and take the schematic over
      // in place, so a mistaken submission the author never fixes doesn't just rot
      // (secondary when Approve now follows — only the right-most action is red)
      + (st.can_fix ? `<button id="scd-fixtakeover" class="btn btn-sm ${st.admin ? 'btn-outline-secondary' : 'btn-accent'}" data-sid="${schematicId}"
             title="Open it in the builder prefilled, fix the flagged issues, and take it over — it re-verifies from scratch under your name (the original author stays credited)."><i class="fa-solid fa-wrench"></i> Fix &amp; take over</button>`
        : (st.fix_rep_needed && !st.mine && (st.flags || []).length ? `<span class="sb-vb-locknote stat_off" title="Fixing a flagged schematic unlocks at reputation ${st.fix_rep_needed} — you're at ${Math.floor(st.my_rep || 0)}. Rep grows as you use the tracker.">Fix unlocks at rep ${st.fix_rep_needed}</span>` : ''))
      // admin override: verify outright, no votes needed (Dustin's desktop)
      // (the red action stays right-most)
      + (st.admin ? `<button id="scd-approve" class="btn btn-sm btn-accent"
             title="Admin override — verify this schematic right now, without waiting for community confirmations"><i class="fa-solid fa-user-shield"></i> Approve now</button>` : '');
    // header: what it is (+ the why in its tooltip) · one meta line · note + diff line
    const why = st.fixes ? 'Verifying it replaces that schematic’s data in place'
      : 'A schematic the tracker didn’t have — verifying it adds it for everyone';
    const by = st.mine ? 'by you'
      : st.submitter ? `by ${escapeHtml(st.submitter)}${st.inherited_from ? ` (originally by ${escapeHtml(st.inherited_from)})` : ''}` : '';
    bar.innerHTML = `${shots ? `<div class="sb-vb-shots">${shots}</div>` : ''}
      <div class="sb-vb-info">
        <div class="sb-vb-title" title="${why}" aria-description="${why}"><i class="fa-solid ${st.fixes ? 'fa-wrench' : 'fa-plus'}"></i>
          <span class="sb-vb-what">${st.fixes ? `Correction to <a role="button" data-openfix="${st.fixes.id}" data-fixname="${escapeHtml(st.fixes.name)}">${escapeHtml(st.fixes.name)}</a>` : 'Missing schematic'}</span>
          <span class="sb-vb-chip" title="Unconfirmed schematics return to draft after 30 days, ready to fix and resubmit">unverified</span></div>
        <div class="sb-vb-sub">${[by, (() => { const t = `${st.votes} of ${st.needed} confirmations${st.mine ? ' from others' : ''}`; // the bars say it; the words are the hover
          return `<span class="sb-vb-votes" role="img" title="${t}" aria-label="${t}">${'<i class="on"></i>'.repeat(Math.min(st.votes, st.needed))}${'<i></i>'.repeat(Math.max(0, st.needed - st.votes))}</span>`; })()].filter(Boolean).join(' · ')}${st.fixes ? '<span class="sb-vb-diff"></span>' : ''}</div>
        ${sbNoteBlock(st)}
      </div>
      <div class="sb-vb-actions">${actions}</div>
      <div id="scd-flagform" class="sb-flagform" hidden>
        <input id="scd-flag-note" class="filter-input" maxlength="500"
          placeholder="What needs fixing? e.g. Reactive Gas should be 45 units, not 40">
        <button id="scd-flag-send" class="btn btn-sm btn-outline-secondary"><i class="fa-solid fa-flag"></i> Flag it</button>
        <button id="scd-flag-cancel" class="btn btn-sm btn-outline-secondary">Cancel</button>
      </div>
      ${(st.flags || []).length ? `<div class="sb-flaglist">
          ${st.flags.map((f) => `<div class="sb-flagrow"><i class="fa-solid fa-flag"></i>
            <span>${escapeHtml(f.note)}</span> <span class="stat_off">— ${escapeHtml(f.by)}</span></div>`).join('')}
          ${st.mine ? '<div class="sb-flaghint stat_off">Reviewers flagged issues — retract, fix them in your draft, and resubmit.</div>' : ''}
        </div>` : ''}`;
    if (st.fixes && typeof scdShowFixDiff === 'function') sbFixDiffNote(bar, st.fixes, schematicId);
  }
  bar.hidden = false;
}

// after the correction's note: how many changes vs the original are highlighted below
// (marks the page once per loaded schematic — bar re-renders after a vote or note reuse it)
let sbFixDiffRun = null;
async function sbFixDiffNote(bar, fixes, sid) {
  if (!sbFixDiffRun || sbFixDiffRun.schem !== scdState.schematic) {
    sbFixDiffRun = { schem: scdState.schematic, p: scdShowFixDiff(fixes.id, sid) };
  }
  const n = await sbFixDiffRun.p;
  if (String(bar.dataset.sid) !== String(sid)) return;
  const slot = bar.querySelector('.sb-vb-diff');
  if (!slot || n < 0) return;
  slot.innerHTML = n
    ? ` · <span class="sb-vb-diffchg scd-chg" title="Highlighted in yellow below — check ${n === 1 ? 'it' : 'them'} against the proof">${n} change${n === 1 ? '' : 's'}</span>`
    : ` · <span class="stat_off">No recipe differences from ${escapeHtml(fixes.name)} — the proof should show what it fixes</span>`;
}

// ---- wiring ----

// verified: a plain community schematic reloads in place (badge, Add to My Schematics,
// community tabs); a correction has just replaced the schematic it fixes and no longer
// exists on its own, so open that one instead of a "Schematic not found" page
function sbAfterVerified(sid, what) {
  const bar = $('#scd-community');
  const fixes = safeInt(bar && bar.dataset.fixes);
  if (fixes) {
    toast(`${what} — the correction is now part of ${bar.dataset.fixname || 'the schematic'}`);
    openSchematicPage(fixes, bar.dataset.fixname);
  } else {
    toast(`${what} — schematic verified`);
    openSchematicPage(sid);
  }
}

async function loadSchemBuilder() {
  await sbLoadMeta();
  await sbLoadDrafts();
  if (!sbState.cur) sbShowView('list');
}

function initSchemBuilder() {
  $('#schem-builder-btn').addEventListener('click', () => showPage('schembuilder'));
  $('#scd-correct').addEventListener('click', () => {
    const sid = safeInt($('#scd-community').dataset.sid);
    if (sid) sbStartCorrection(sid, (scdState.schematic && scdState.schematic.schematicName) || '');
  });

  // Confirm-accurate vote on the schematic detail page (+ proof viewer + retract)
  $('#scd-community').addEventListener('click', async (e) => {
    const fx = e.target.closest('[data-openfix]');
    if (fx) { openSchematicPage(fx.dataset.openfix, fx.dataset.fixname); return; }
    const takeover = e.target.closest('#scd-fixtakeover');
    if (takeover) {
      const nm = (scdState.schematic && scdState.schematic.schematicName) || '';
      sbStartFixTakeover(safeInt(takeover.dataset.sid), nm);
      return;
    }
    const shot = e.target.closest('[data-shotview]');
    if (shot) { sbShowShot(shot.dataset.shotview); return; }
    if (e.target.closest('#scd-note-edit')) {
      $('#scd-note-view').hidden = true;
      $('#scd-noteform').hidden = false;
      const inp = $('#scd-note-input');
      inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length);
      return;
    }
    if (e.target.closest('#scd-note-cancel')) { $('#scd-noteform').hidden = true; $('#scd-note-view').hidden = false; return; }
    if (e.target.closest('#scd-note-save')) {
      const sid = safeInt($('#scd-community').dataset.sid);
      let res;
      try { res = await apiFetch('POST', 'api/user_schematics.php', { data: { action: 'note', schematic_id: sid, note: $('#scd-note-input').value } }); }
      catch (err) { res = { ok: false, error: String(err) }; }
      if (!res.ok) { toast(res.error || 'Saving the note failed', false); return; }
      toast(res.data.note ? 'Note saved — reviewers see it here and in the review queue' : 'Note removed');
      sbRenderVerifyBar(sid, true);
      return;
    }
    const retract = e.target.closest('#scd-retract');
    if (retract) {
      if (!confirmArm(retract, 'Click again to retract this schematic')) return;
      let res;
      try { res = await apiFetch('POST', 'api/user_schematics.php', { data: { action: 'retract', schematic_id: safeInt(retract.dataset.sid) } }); }
      catch (err) { res = { ok: false, error: String(err) }; }
      if (!res.ok) { toast(res.error || 'Retracting failed', false); return; }
      toast('Retracted — it\'s gone from the site and search; your draft (if kept) is editable again');
      showPage('schematics');
      loadSchematics();
      return;
    }
    if (e.target.closest('#scd-approve')) {
      const sid = safeInt($('#scd-community').dataset.sid);
      let res;
      try { res = await apiFetch('POST', 'api/user_schematics.php', { data: { action: 'approve', schematic_id: sid } }); }
      catch (err) { res = { ok: false, error: String(err) }; }
      if (!res.ok) { toast(res.error || 'Approve failed', false); return; }
      sbAfterVerified(sid, 'Approved');
      return;
    }
    if (e.target.closest('#scd-unconfirm')) {
      const sid = safeInt($('#scd-community').dataset.sid);
      let res;
      try { res = await apiFetch('POST', 'api/user_schematics.php', { data: { action: 'unvote', schematic_id: sid } }); }
      catch (err) { res = { ok: false, error: String(err) }; }
      if (!res.ok) { toast(res.error || 'Undo failed', false); return; }
      toast(`Confirmation withdrawn — ${res.data.votes} of ${res.data.needed}`);
      sbRenderVerifyBar(sid, true);
      return;
    }
    if (e.target.closest('#scd-flag')) {
      const form = $('#scd-flagform');
      form.hidden = false;
      $('#scd-flag-note').focus();
      return;
    }
    if (e.target.closest('#scd-flag-cancel')) { $('#scd-flagform').hidden = true; return; }
    if (e.target.closest('#scd-flag-send')) {
      const sid = safeInt($('#scd-community').dataset.sid);
      const note = $('#scd-flag-note').value.trim();
      if (note.length < 5) { toast('Say what needs fixing (a few words at least)', false); return; }
      let res;
      try { res = await apiFetch('POST', 'api/user_schematics.php', { data: { action: 'flag', schematic_id: sid, note } }); }
      catch (err) { res = { ok: false, error: String(err) }; }
      if (!res.ok) { toast(res.error || 'Flagging failed', false); return; }
      toast('Flagged — the submitter will see your note');
      sbRenderVerifyBar(sid, true);
      return;
    }
    if (!e.target.closest('#scd-confirm')) return;
    const sid = safeInt($('#scd-community').dataset.sid);
    let res;
    try { res = await apiFetch('POST', 'api/user_schematics.php', { data: { action: 'vote', schematic_id: sid } }); }
    catch (err) { res = { ok: false, error: String(err) }; }
    if (!res.ok) { toast(res.error || 'Confirming failed', false); return; }
    if (res.data.verified) { sbAfterVerified(sid, 'That was the last confirmation'); return; }
    toast(`Confirmed — ${res.data.votes} of ${res.data.needed}`);
    sbRenderVerifyBar(sid, true);
  });
  $('#scd-community').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.id === 'scd-flag-note') $('#scd-flag-send').click();
    if (e.key === 'Enter' && e.target.id === 'scd-note-input') $('#scd-note-save').click();
    if (e.key === 'Escape' && e.target.id === 'scd-note-input') $('#scd-note-cancel').click();
  });
  // mode toggle: brand-new submission vs a correction to an existing one.
  // Fix mode hides the whole form until the target schematic is picked.
  $('#sb-mode-fix').addEventListener('click', () => {
    if (safeInt(sbState.cur?.body?.fixes_id) > 0) return; // already linked
    sbState.fixPicking = true;
    sbRenderFixChip(sbState.cur.body);
    $('#sb-fix-search').focus();
  });
  $('#sb-mode-new').addEventListener('click', () => {
    sbState.fixPicking = false;
    if (safeInt(sbState.cur?.body?.fixes_id) > 0) {
      delete sbState.cur.body.fixes_id;
      delete sbState.cur.body.fixes_name;
      delete sbState.cur.body.fix_note;
      sbMarkDirty();
    }
    sbRenderEditor();
  });
  $('#sb-fix-clear').addEventListener('click', () => {
    sbState.fixPicking = false;
    delete sbState.cur.body.fixes_id;
    delete sbState.cur.body.fixes_name;
    delete sbState.cur.body.fix_note;
    sbMarkDirty();
    sbRenderEditor();
  });
  let sbFixTimer = null;
  $('#sb-fix-search').addEventListener('input', (e) => {
    clearTimeout(sbFixTimer);
    const q = e.target.value.trim();
    if (q.length < 2) { $('#sb-fix-results').hidden = true; return; }
    sbFixTimer = setTimeout(async () => {
      let res;
      try { res = await api().search_schematics({ search: q, page: 1 }); } catch (_) { res = null; }
      const rows = ((res && res.ok && res.data && (res.data.results || res.data.schematics)) || []).slice(0, 8);
      $('#sb-fix-results').innerHTML = rows.map((s) =>
        `<div class="mysd-opt" data-fixpick="${s.id}" data-fixname="${escapeHtml(s.name)}">${escapeHtml(s.name)}
           <span class="mysd-opt-meta">${escapeHtml(s.parent || '')}</span></div>`).join('')
        || '<div class="mysd-opt stat_off">No matches</div>';
      $('#sb-fix-results').hidden = false;
    }, 250);
  });
  $('#sb-fix-results').addEventListener('click', (e) => {
    const pick = e.target.closest('[data-fixpick]');
    if (!pick) return;
    $('#sb-fix-search').value = '';
    sbState.fixPicking = false;
    sbPrefillFromFix(safeInt(pick.dataset.fixpick), pick.dataset.fixname);
  });

  $('#sb-new').addEventListener('click', () => sbOpenDraft(0));
  $('#sb-back').addEventListener('click', async () => {
    if (sbState.dirty) await sbSave();
    sbState.cur = null;
    sbShowView('list');
    sbLoadDrafts();
  });
  $('#sb-submit').addEventListener('click', sbSubmit);

  // collapsible sections — click a header to fold it away
  document.querySelectorAll('#sb-edit-view [data-sbsec]').forEach((h) => {
    h.addEventListener('click', () => h.closest('.sb-section').classList.toggle('collapsed'));
  });

  $('#sb-drafts').addEventListener('click', (e) => {
    const del = e.target.closest('[data-sbdel]');
    if (del) {
      if (!confirmArm(del, 'Click again to delete this draft')) return;
      apiFetch('DELETE', `api/user_schematics.php?id=${safeInt(del.dataset.sbdel)}`).then(() => sbLoadDrafts());
      return;
    }
    const view = e.target.closest('[data-sbview]');
    if (view) { openSchematicPage(view.dataset.sbview); return; }
    // duplicate: copy the body into a brand-new draft (snickerfritz — armor
    // sets are ~10 near-identical pieces). Proof shots stay behind: they
    // prove the ORIGINAL item, the copy needs its own.
    const dup = e.target.closest('[data-sbdup]');
    if (dup) {
      apiFetch('GET', 'api/user_schematics.php', { params: { id: safeInt(dup.dataset.sbdup) } }).then(async (res) => {
        if (!res.ok || !res.data?.draft) { toast(res.error || 'Could not load that draft', false); return; }
        const body = { ...sbEmptyBody(), ...(res.data.draft.body || {}) };
        body.name = `${body.name || 'Untitled schematic'} (copy)`;
        body.screenshots = [];
        const r2 = await apiFetch('POST', 'api/user_schematics.php',
          { data: { action: 'save', draft: { id: 0, body, parent_draft_id: 0 } } })
          .catch((err) => ({ ok: false, error: String(err) }));
        if (!r2.ok) { toast(r2.error || 'Duplicating failed', false); return; }
        toast(`Copied — “${body.name}” is a fresh draft, rename it and adjust the details`);
        await sbLoadDrafts();
        sbOpenDraft(safeInt(r2.data.id));
      }).catch((err) => toast(String(err), false));
      return;
    }
    const open = e.target.closest('[data-sbopen]');
    if (open) sbOpenDraft(safeInt(open.dataset.sbopen));
  });

  // basics — every change autosaves
  const bind = (sel, key, transform) => $(sel).addEventListener('input', (e) => {
    if (!sbState.cur) return;
    sbState.cur.body[key] = transform ? transform(e.target) : e.target.value;
    if (key === 'name') $('#sb-edit-title').textContent = e.target.value || 'New schematic';
    sbMarkDirty();
  });
  bind('#sb-f-name', 'name');
  bind('#sb-fix-note', 'fix_note');
  // live name-collision check — the one submit rule the bar couldn't mirror
  let sbNameTimer = null;
  $('#sb-f-name').addEventListener('input', (e) => {
    clearTimeout(sbNameTimer);
    const name = e.target.value.trim().toLowerCase();
    sbState.nameTaken = null;
    if (!name) { sbRenderProgress(); return; }
    sbNameTimer = setTimeout(async () => {
      let res;
      try { res = await api().search_schematics({ search: name, page: 1 }); }
      catch (_) { return; }
      const hit = ((res.ok && res.data && res.data.results) || [])
        .some((s) => String(s.name || '').trim().toLowerCase() === name);
      sbState.nameTaken = hit ? name : null;
      sbRenderProgress();
    }, 400);
  });
  bind('#sb-f-desc', 'description');
  bind('#sb-f-category', 'category_id', (el) => safeInt(el.value));
  bind('#sb-f-quality', 'quality');
  bind('#sb-f-size', 'size', (el) => safeInt(el.value));
  bind('#sb-f-type', 'type');
  bind('#sb-f-crate', 'crate_size', (el) => safeInt(el.value));
  $('#sb-f-exp').addEventListener('change', (e) => { sbState.cur.body.exp_benefit = e.target.checked; sbMarkDirty(); });
  $('#sb-f-manuf').addEventListener('change', (e) => {
    const b = sbState.cur.body;
    b.manufactured = e.target.checked;
    // crate size follows manufacturability: 100 is the standard factory crate
    if (e.target.checked && !safeInt(b.crate_size)) b.crate_size = 100;
    if (!e.target.checked) b.crate_size = 0;
    $('#sb-f-crate').value = b.crate_size;
    sbMarkDirty();
  });

  $('#sb-res-add').addEventListener('click', () => {
    sbState.cur.body.resources.push({ desc: '', code: '', resourceName: '', units: null });
    sbRenderResources(); sbMarkDirty();
  });
  $('#sb-form-add').addEventListener('click', () => {
    sbState.cur.body.formulas.push({ name: '', weights: {} });
    sbRenderFormulas(); sbMarkDirty();
  });
  $('#sb-comp-add').addEventListener('click', () => {
    sbState.cur.body.components.push({ desc: '', number: null, similar: false, optional: false, looted: false });
    sbRenderComponents(); sbMarkDirty();
  });

  // appearance / model association
  let sbModelTimer = null;
  $('#sb-model-search').addEventListener('input', (e) => {
    clearTimeout(sbModelTimer);
    sbModelTimer = setTimeout(() => sbModelSearch(e.target.value.trim()), 250);
  });
  $('#sb-model-results').addEventListener('click', (e) => {
    const pick = e.target.closest('[data-modelpick]');
    if (!pick) return;
    sbState.cur.body.model_from = safeInt(pick.dataset.modelpick);
    sbState.cur.body.model_from_name = pick.dataset.name;
    $('#sb-model-results').hidden = true;
    sbRenderModelPick();
    sbMarkDirty();
  });
  $('#sb-model-clear').addEventListener('click', () => {
    delete sbState.cur.body.model_from;
    delete sbState.cur.body.model_from_name;
    sbRenderModelPick();
    sbMarkDirty();
  });

  // proof screenshots
  $('#sb-shot-add').addEventListener('click', () => $('#sb-shot-file').click());
  $('#sb-shot-file').addEventListener('change', (e) => {
    if (e.target.files?.length) sbUploadShots([...e.target.files]);
    e.target.value = '';
  });
  $('#sb-shots').addEventListener('click', async (e) => {
    const del = e.target.closest('[data-shotdel]');
    if (del) {
      let res;
      try {
        res = await apiFetch('POST', 'api/user_schematics.php',
          { data: { action: 'shot_del', id: sbState.cur.id, url: del.dataset.shotdel } });
      } catch (err) { res = { ok: false, error: String(err) }; }
      if (!res.ok) { toast(res.error || 'Removing failed', false); return; }
      sbState.cur.body.screenshots = res.data.screenshots || [];
      sbRenderShots();
      sbRenderProgress();
      return;
    }
    const view = e.target.closest('[data-shotview]');
    if (view) sbShowShot(view.dataset.shotview);
  });

  $('#sb-resources').addEventListener('input', (e) => {
    const row = e.target.closest('[data-sbres]');
    if (!row) return;
    if (e.target.classList.contains('sb-classfilter')) {
      sbRenderClassOpts(row.querySelector('.sb-classopts'), e.target.value);
      return;
    }
    const r = sbState.cur.body.resources[safeInt(row.dataset.sbres)];
    const f = e.target.dataset.rf;
    if (f === 'desc') r.desc = e.target.value;
    if (f === 'units') r.units = safeInt(e.target.value);
    sbMarkDirty();
  });
  $('#sb-resources').addEventListener('keydown', (e) => {
    if (!e.target.classList.contains('sb-classfilter')) return;
    if (e.key === 'Escape') { sbCloseClassMenus(); return; }
    if (e.key === 'Enter') {
      e.preventDefault();
      e.target.closest('.cselect-menu').querySelector('.sb-classopt')?.click();
    }
  });
  $('#sb-resources').addEventListener('click', (e) => {
    const del = e.target.closest('[data-rdel]');
    if (del) { sbState.cur.body.resources.splice(safeInt(del.dataset.rdel), 1); sbRenderResources(); sbMarkDirty(); return; }
    const opt = e.target.closest('.sb-classopt');
    if (opt) {
      const row = e.target.closest('[data-sbres]');
      const r = sbState.cur.body.resources[safeInt(row.dataset.sbres)];
      r.code = opt.dataset.code;
      r.resourceName = opt.dataset.desc;
      sbCloseClassMenus();
      sbRenderResources();
      sbMarkDirty();
      return;
    }
    const btn = e.target.closest('.sb-classsel .cselect-btn');
    if (btn) {
      const sel = btn.closest('.sb-classsel');
      const menu = sel.querySelector('.cselect-menu');
      const wasOpen = !menu.hidden;
      sbCloseClassMenus();
      if (!wasOpen) {
        // .cselect-menu is position:fixed — it must be placed at the button
        // every open, exactly like the My Schematics picker does
        const r = btn.getBoundingClientRect();
        menu.style.left = `${r.left}px`;
        menu.style.minWidth = `${Math.min(r.width, 520)}px`;
        menu.hidden = false;
        const filter = menu.querySelector('.sb-classfilter');
        filter.value = '';
        sbRenderClassOpts(menu.querySelector('.sb-classopts'));
        const below = window.innerHeight - r.bottom - 10;
        if (below >= 160) {
          menu.style.top = `${r.bottom + 3}px`;
          menu.style.maxHeight = `${Math.min(300, below)}px`;
        } else {
          const h = Math.min(300, r.top - 10);
          menu.style.top = `${r.top - h - 3}px`;
          menu.style.maxHeight = `${h}px`;
        }
        filter.focus();
      }
    }
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.sb-classsel')) sbCloseClassMenus();
  });

  $('#sb-formulas').addEventListener('input', (e) => {
    const row = e.target.closest('[data-sbform]');
    if (!row) return;
    const f = sbState.cur.body.formulas[safeInt(row.dataset.sbform)];
    if (e.target.dataset.ff === 'name') f.name = e.target.value;
    if (e.target.dataset.fw) {
      f.weights = sbWeightsObj(f.weights);
      const v = safeInt(e.target.value);
      if (v > 0) f.weights[e.target.dataset.fw] = v; else delete f.weights[e.target.dataset.fw];
      const total = SB_STATS.reduce((a, s) => a + safeInt(f.weights[s]), 0);
      const badge = row.querySelector('.sb-ftotal');
      badge.textContent = `${total}%`;
      badge.className = `sb-ftotal ${total === 100 || total === 99 ? 'ok' : 'bad'}`;
    }
    sbRenderFormulaDups();
    sbMarkDirty();
  });
  $('#sb-formulas').addEventListener('click', (e) => {
    const del = e.target.closest('[data-fdel]');
    if (del) { sbState.cur.body.formulas.splice(safeInt(del.dataset.fdel), 1); sbRenderFormulas(); sbMarkDirty(); }
    const mg = e.target.closest('[data-fmerge]');
    if (mg) {
      const forms = sbState.cur.body.formulas;
      const from = forms[safeInt(mg.dataset.fmerge)], into = forms[safeInt(mg.dataset.finto)];
      if (!from || !into) return;
      const a = (into.name || '').trim(), b = (from.name || '').trim();
      into.name = !a ? b : (!b || a.toLowerCase().includes(b.toLowerCase()) ? a : `${a} & ${b}`).slice(0, 120);
      forms.splice(safeInt(mg.dataset.fmerge), 1);
      sbRenderFormulas(); sbMarkDirty();
      toast(`Merged into "${into.name || 'line'}"`);
    }
  });

  $('#sb-components').addEventListener('input', (e) => {
    const row = e.target.closest('[data-sbcomp]');
    if (!row) return;
    const i = safeInt(row.dataset.sbcomp);
    const cp = sbState.cur.body.components[i];
    const f = e.target.dataset.cf;
    if (f === 'desc') {
      cp.desc = e.target.value;
      delete cp.schematic_id; delete cp.draft_id; // retyping unlinks
      clearTimeout(sbState.compSearchTimer);
      sbState.compSearchTimer = setTimeout(() => sbCompSearch(i, cp.desc.trim()), 250);
    }
    if (f === 'number') cp.number = safeInt(e.target.value);
    sbMarkDirty();
  });
  $('#sb-components').addEventListener('change', (e) => {
    const row = e.target.closest('[data-sbcomp]');
    if (!row) return;
    const cp = sbState.cur.body.components[safeInt(row.dataset.sbcomp)];
    const f = e.target.dataset.cf;
    if (f === 'similar' || f === 'optional' || f === 'looted') { cp[f] = e.target.checked; sbMarkDirty(); }
  });
  $('#sb-components').addEventListener('click', async (e) => {
    const del = e.target.closest('[data-cdel]');
    if (del) { sbState.cur.body.components.splice(safeInt(del.dataset.cdel), 1); sbRenderComponents(); sbMarkDirty(); return; }
    const link = e.target.closest('[data-clink]');
    if (link) {
      const row = e.target.closest('[data-sbcomp]');
      const cp = sbState.cur.body.components[safeInt(row.dataset.sbcomp)];
      cp.schematic_id = safeInt(link.dataset.clink);
      cp.desc = link.dataset.cname;
      delete cp.draft_id;
      delete cp.category_id;
      sbRenderComponents(); sbMarkDirty();
      return;
    }
    const ccat = e.target.closest('[data-ccat]');
    if (ccat) {
      const row = e.target.closest('[data-sbcomp]');
      const cp = sbState.cur.body.components[safeInt(row.dataset.sbcomp)];
      cp.category_id = safeInt(ccat.dataset.ccat);
      cp.desc = ccat.dataset.cname;
      delete cp.schematic_id;
      delete cp.draft_id;
      sbRenderComponents(); sbMarkDirty();
      return;
    }
    const dlink = e.target.closest('[data-cdraft]');
    if (dlink) {
      const row = e.target.closest('[data-sbcomp]');
      const cp = sbState.cur.body.components[safeInt(row.dataset.sbcomp)];
      cp.draft_id = safeInt(dlink.dataset.cdraft);
      cp.desc = dlink.dataset.cname;
      delete cp.schematic_id;
      sbRenderComponents(); sbMarkDirty();
      toast('Linked to your draft — submit that subcomponent before this schematic');
      return;
    }
    const cnew = e.target.closest('[data-cnew]');
    if (cnew) {
      const i = safeInt(cnew.dataset.cnew);
      sbSpawnChild(i, sbState.cur.body.components[i].desc.trim());
    }
  });
}
