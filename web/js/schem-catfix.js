/* Fix category — community correction of a schematic's item category (Ideas #73,
   requested by Artho). Many schematics came in under the wrong category, or one
   their profession didn't have; a small pencil after the breadcrumb opens a
   dialog listing every category by profession, and the move saves for everyone
   through api/schematic_edits.php (action 'category', audited in the edit
   history like the other pencils). The list is the builder's (sbLoadMeta), so
   the categories the site adds show up here and in Suggest a correction alike. */

const sccState = { sid: null, s: null };

function sccEnsureDialog() {
  if ($('#scc-modal')) return;
  const d = document.createElement('div');
  d.id = 'scc-modal';
  d.className = 'key-gate';
  d.hidden = true;
  d.innerHTML = `
    <div class="key-gate-card sp-card inv-add-card">
      <h2>Fix category</h2>
      <div class="settings-hint" id="scc-hint"></div>
      <div class="inv-add-field">
        <label class="sp-field-label" for="scc-select">Category</label>
        <select id="scc-select" class="form-select filter-input"></select>
      </div>
      <div class="settings-hint scc-note">The profession comes with the category. Everyone sees the change, and it's listed in the edit history.</div>
      <div class="inv-add-actions">
        <button id="scc-cancel" class="btn btn-sm btn-outline-secondary">Cancel</button>
        <button id="scc-save" class="btn btn-sm btn-accent"><i class="fa-solid fa-check"></i> Save</button>
      </div>
    </div>`;
  document.body.appendChild(d);
  const close = () => { d.hidden = true; };
  bindBackdropClose(d, close);
  $('#scc-cancel').addEventListener('click', close);
  d.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  $('#scc-save').addEventListener('click', sccSave);
}

async function sccOpen() {
  const s = sccState.s;
  if (!s) return;
  sccEnsureDialog();
  if (typeof sbLoadMeta === 'function') await sbLoadMeta();
  const cats = (typeof sbState !== 'undefined' && sbState.cats) || [];
  if (!cats.length) { toast('Couldn’t load the category list — try again in a moment', false); return; }
  const cur = cats.find((c) => c.description === s.schematicCategory && c.parent === s.schematicCategoryParent);
  // grouped by profession, and each option names its profession too — a closed
  // select shows only the option, and "Container" alone is now ambiguous
  const byParent = {};
  cats.forEach((c) => { (byParent[c.parent] = byParent[c.parent] || []).push(c); });
  const sel = cur ? safeInt(cur.category_id) : 0;
  $('#scc-select').innerHTML = (sel ? '' : '<option value="">Pick a category…</option>')
    + Object.keys(byParent).sort().map((p) => `<optgroup label="${escapeHtml(p)}">${byParent[p].map((c) =>
      `<option value="${safeInt(c.category_id)}"${safeInt(c.category_id) === sel ? ' selected' : ''}>${escapeHtml(`${p} › ${c.description}`)}</option>`).join('')}</optgroup>`).join('');
  $('#scc-hint').innerHTML = `<b>${escapeHtml(s.schematicName || '')}</b> is listed under <b>${escapeHtml(
    [s.schematicCategoryParent, s.schematicCategory].filter(Boolean).join(' › ') || 'no category')}</b>. Wrong? Pick the right one.`;
  $('#scc-modal').hidden = false;
  $('#scc-select').focus();
}

async function sccSave() {
  const cat = safeInt($('#scc-select').value);
  if (!cat) { toast('Pick a category first', false); return; }
  const btn = $('#scc-save');
  btn.disabled = true;
  let res;
  try {
    res = await apiFetch('POST', 'api/schematic_edits.php', {
      data: { action: 'category', schematic_id: safeInt(sccState.sid), category_id: cat },
    });
  } catch (e) { res = { ok: false, error: String(e) }; }
  btn.disabled = false;
  if (!res.ok) { toast(res.error || 'Saving failed — site update pending?', false); return; }
  $('#scc-modal').hidden = true;
  const s = sccState.s;
  if (s && String(scdState.id) === String(sccState.sid) && res.data) {
    s.schematicCategory = res.data.category;
    s.schematicCategoryParent = res.data.parent;
    renderSchematicPage(s); // breadcrumbs follow at once
    sccDecorate();
  }
  toast(`Moved to ${res.data ? `${res.data.parent} › ${res.data.category}` : 'the new category'} — thanks for the fix`);
}

// pencil after the breadcrumb's category level (or after the name when it has none)
function sccDecorate() {
  const crumbs = $('#scd-crumbs');
  if (!crumbs || crumbs.querySelector('.scc-pen')) return;
  const s = sccState.s;
  if (!s || s.communitySubmitted) return; // unverified submissions are fixed in the builder
  const pen = document.createElement('button');
  pen.type = 'button';
  pen.className = 'btn btn-icon scc-pen';
  pen.title = 'Wrong category? Fix it for everyone';
  pen.innerHTML = '<i class="fa-solid fa-pen"></i>';
  pen.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); sccOpen(); });
  const cur = crumbs.querySelector('.crumb-current');
  if (cur) crumbs.insertBefore(pen, cur.previousElementSibling || cur); else crumbs.appendChild(pen);
}

document.addEventListener('scd:loaded', (e) => {
  sccState.sid = e.detail.id;
  sccState.s = e.detail.schematic;
  sccDecorate();
});
