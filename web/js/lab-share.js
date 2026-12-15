/* Share Lab builds (Ideas #44) — a min/max build as a short code.
   Share (bench header, or the share icon on a saved experiment) stores a frozen
   copy of the build on the site (api/lab_shares.php) and hands back a code like
   LAB-7KQ2MX, with a ready-to-paste Discord message. Open shared build (on the
   experiments page) takes the code — or the whole pasted message — and puts the
   same schematic, lines, buffs and picks on your bench as a new, unsaved
   experiment; Save Experiment keeps it. Picks that have despawned out of the
   pool are left empty, and the toast says so. */

const lshState = { build: null, code: '' };

const LSH_CODE_RE = /\bLAB[\s\-_:]*([2-9A-HJ-NP-Z]{6})\b/i;

// "LAB-7KQ2MX", "lab 7kq2mx", "7KQ2MX" or a whole Discord message -> "LAB-7KQ2MX" | ''
function lshParseCode(raw) {
  const s = String(raw || '').trim();
  const m = s.match(LSH_CODE_RE);
  if (m) return `LAB-${m[1].toUpperCase()}`;
  const bare = s.replace(/[^0-9a-z]/gi, '').toUpperCase();
  return /^[2-9A-HJ-NP-Z]{6}$/.test(bare) ? `LAB-${bare}` : '';
}

// the bench as a shareable build (same shape a saved experiment has)
function lshBenchBuild() {
  if (!labState.schematic) return null;
  const { byFormula, cost } = labBench();
  const existing = labState.currentExpId && labState.experiments.find((x) => x.id === labState.currentExpId);
  return {
    schematic_id: labState.schematic.id,
    schematic_name: labState.schematic.name,
    name: (existing && existing.name) || labState.draftName || labState.schematic.name,
    formula_ids: [...labState.checked],
    picks: labState.slots.filter((s) => s.pick).map((s) => ({ slot: s.label, code: s.code, id: s.pick.id, name: s.pick.name })),
    boosts: labState.boosts.filter((b) => b.on).map((b) => b.key),
    threshold: labState.threshold,
    capV: 2,
    results: byFormula.map((l) => ({ desc: l.formula.formulaDescription, q: l.composite })),
    capped: byFormula.length > 0 && byFormula.every((l) => l.capped),
    cost: Math.round(cost),
    notes: (existing && existing.notes) || labState.draftNotes || '',
  };
}

function lshResultText(b) {
  b = labMigrateCap(b); // pre-capV shares were judged against 960
  if (b.capped) return 'caps every line';
  const worst = (b.results || []).reduce((m, r) => (r.q != null && (m === null || r.q < m) ? r.q : m), null);
  return worst === null ? 'not every slot filled' : `${Math.max(0, (b.threshold || LAB_CAP) - worst).toFixed(0)} short of cap`;
}

// what lands in Discord: enough to judge the build without the app, plus the code
function lshMessage(b, code) {
  const picks = (b.picks || []).map((p) => `${p.slot}: ${p.name}`).join(' · ');
  return [
    `Lab build — ${b.name && b.name !== b.schematic_name ? `${b.name} (${b.schematic_name})` : b.schematic_name}: ${lshResultText(b)}, ~${fmtNum(b.cost)} cr`,
    picks ? `Picks: ${picks}` : '',
    `Open it in SWG Tracker › The Laboratory › Open shared build: ${code}`,
  ].filter(Boolean).join('\n');
}

// ---- dialogs (built once, key-gate like the rest of the app) ----------------

function lshEnsureDialogs() {
  if ($('#lsh-share-modal')) return;
  const share = document.createElement('div');
  share.id = 'lsh-share-modal';
  share.className = 'key-gate';
  share.hidden = true;
  share.innerHTML = `
    <div class="key-gate-card sp-card inv-add-card lsh-card">
      <h2>Share this build</h2>
      <div id="lsh-summary" class="lsh-summary"></div>
      <label class="lsh-notes-opt"><input type="checkbox" id="lsh-notes" class="form-check-input"> Include my notes</label>
      <div id="lsh-result" class="lsh-result" hidden>
        <div class="settings-hint">Anyone with this code can open the same picks in their Laboratory. It's a snapshot — later changes to your experiment don't change it.</div>
        <div class="lsh-code-row"><span id="lsh-code" class="lsh-code"></span>
          <button id="lsh-copycode" class="btn btn-sm btn-outline-secondary"><i class="fa-regular fa-copy"></i> Copy code</button></div>
      </div>
      <div class="inv-add-actions">
        <button id="lsh-close" class="btn btn-sm btn-outline-secondary">Close</button>
        <button id="lsh-copymsg" class="btn btn-sm btn-outline-secondary" hidden title="The build, its picks and the code — ready to paste in Discord"><i class="fa-regular fa-comment"></i> Copy message</button>
        <button id="lsh-make" class="btn btn-sm btn-accent"><i class="fa-solid fa-share-nodes"></i> Get share code</button>
      </div>
    </div>`;
  document.body.appendChild(share);

  const open = document.createElement('div');
  open.id = 'lsh-open-modal';
  open.className = 'key-gate';
  open.hidden = true;
  open.innerHTML = `
    <div class="key-gate-card sp-card inv-add-card">
      <h2>Open a shared build</h2>
      <div class="settings-hint">Paste the code someone shared — like <b>LAB-7KQ2MX</b> — or their whole message. It opens on your bench as a new experiment; save it to keep it.</div>
      <div class="inv-add-field">
        <label class="sp-field-label" for="lsh-open-input">Build code</label>
        <input id="lsh-open-input" type="text" class="form-control filter-input" autocomplete="off" placeholder="LAB-7KQ2MX">
      </div>
      <div class="inv-add-actions">
        <button id="lsh-open-cancel" class="btn btn-sm btn-outline-secondary">Cancel</button>
        <button id="lsh-open-go" class="btn btn-sm btn-accent"><i class="fa-solid fa-flask"></i> Open on bench</button>
      </div>
    </div>`;
  document.body.appendChild(open);

  const closeShare = () => { share.hidden = true; };
  const closeOpen = () => { open.hidden = true; };
  bindBackdropClose(share, closeShare);
  bindBackdropClose(open, closeOpen);
  share.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeShare(); });
  open.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeOpen();
    if (e.key === 'Enter') lshOpenGo();
  });
  $('#lsh-close').addEventListener('click', closeShare);
  $('#lsh-open-cancel').addEventListener('click', closeOpen);
  $('#lsh-make').addEventListener('click', lshMake);
  $('#lsh-notes').addEventListener('change', () => { if (lshState.code) lshMake(); }); // re-share with/without notes
  $('#lsh-copycode').addEventListener('click', () => copyTextToClipboard(lshState.code, `Copied ${lshState.code}`));
  $('#lsh-copymsg').addEventListener('click', () => copyTextToClipboard(lshMessage(lshState.build, lshState.code), 'Copied — paste it in Discord'));
  $('#lsh-open-go').addEventListener('click', lshOpenGo);
}

function lshOpenShare(build) {
  if (!build || !(build.picks || []).length) { toast('Pick at least one resource before sharing', false); return; }
  lshEnsureDialogs();
  lshState.build = build;
  lshState.code = '';
  $('#lsh-summary').innerHTML = `<b>${escapeHtml(build.name || build.schematic_name || '')}</b>${build.name && build.name !== build.schematic_name
    ? ` <span class="stat_off">· ${escapeHtml(build.schematic_name)}</span>` : ''}
    <div class="lsh-sub">${escapeHtml(lshResultText(build))} · ${fmtNum(build.cost)} cr · ${(build.picks || []).length} pick${(build.picks || []).length === 1 ? '' : 's'}</div>
    <div class="lsh-picks">${(build.picks || []).map((p) => `<span class="mys-loadout" title="${escapeHtml(p.slot)}">${escapeHtml(p.name)}</span>`).join(' ')}</div>`;
  $('#lsh-notes').checked = false;
  $('#lsh-notes').closest('label').hidden = !labNotesText(build.notes || '');
  $('#lsh-result').hidden = true;
  $('#lsh-copymsg').hidden = true;
  $('#lsh-make').hidden = false;
  $('#lsh-share-modal').hidden = false;
}

async function lshMake() {
  const b = lshState.build;
  if (!b) return;
  const btn = $('#lsh-make');
  btn.disabled = true;
  const body = { ...b, notes: $('#lsh-notes').checked ? (b.notes || '') : '' };
  let res;
  try { res = await apiFetch('POST', 'api/lab_shares.php', { data: { build: body } }); }
  catch (e) { res = { ok: false, error: String(e) }; }
  btn.disabled = false;
  if (!res.ok || !res.data || !res.data.code) { toast(res.error || 'Couldn’t make a share code — site update pending?', false); return; }
  lshState.code = res.data.code;
  $('#lsh-code').textContent = lshState.code;
  $('#lsh-result').hidden = false;
  $('#lsh-make').hidden = true;
  $('#lsh-copymsg').hidden = false;
  copyTextToClipboard(lshState.code, `Share code ${lshState.code} copied`);
}

function lshOpenDialog(prefill = '') {
  lshEnsureDialogs();
  $('#lsh-open-input').value = prefill;
  $('#lsh-open-modal').hidden = false;
  $('#lsh-open-input').focus();
}

async function lshOpenGo() {
  const code = lshParseCode($('#lsh-open-input').value);
  if (!code) { toast('That doesn’t look like a build code — they look like LAB-7KQ2MX', false); return; }
  const btn = $('#lsh-open-go');
  btn.disabled = true;
  let res;
  try { res = await apiFetch('GET', 'api/lab_shares.php', { params: { code } }); }
  catch (e) { res = { ok: false, error: String(e) }; }
  btn.disabled = false;
  if (!res.ok || !res.data || !res.data.build) { toast(res.error || 'Couldn’t open that build — site update pending?', false); return; }
  $('#lsh-open-modal').hidden = true;
  await lshImport(res.data.build, res.data.mine ? '' : res.data.by);
}

// bench <- shared build: replay it like a saved experiment, then detach it so
// Save Experiment makes a NEW one (named after the build and who shared it)
async function lshImport(b, by) {
  if (!safeInt(b.schematic_id)) { toast('That build has no schematic', false); return; }
  if (!loadedPages.has('lab')) { loadedPages.add('lab'); await loadLab(); }
  showPage('lab');
  const name = String(b.name || b.schematic_name || '').slice(0, 80);
  await labLoadExperiment({
    id: null,
    schematic_id: safeInt(b.schematic_id),
    schematic_name: String(b.schematic_name || ''),
    formula_ids: (b.formula_ids || []).map(String),
    picks: b.picks || [],
    boosts: b.boosts || [],
    // a build shared before capV carries the old 960 default — judge it against 100%
    threshold: labMigrateCap({ threshold: safeInt(b.threshold) || labState.threshold, capV: b.capV }).threshold,
  });
  labState.currentExpId = null;
  labState.draftName = by ? `${name} (from ${String(by).slice(0, 40)})` : name;
  labState.draftNotes = b.notes ? labSanitizeHtml(String(b.notes)) : '';
  labRenderAll();
  const placed = labState.slots.filter((s) => s.pick).length;
  const missing = (b.picks || []).length - placed;
  toast(missing > 0
    ? `Opened ${name} — ${missing} pick${missing === 1 ? ' is' : 's are'} no longer available; choose a replacement, then Save Experiment`
    : `Opened ${name}${by ? ` from ${by}` : ''} — Save Experiment to keep it`, missing <= 0);
}

document.addEventListener('DOMContentLoaded', () => {
  $('#lab-share')?.addEventListener('click', () => lshOpenShare(lshBenchBuild()));
  $('#lab-openshared')?.addEventListener('click', () => lshOpenDialog());
});
