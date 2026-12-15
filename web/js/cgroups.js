// ---- Crafting Groups (Advanced tools, Ideas #17) ----
// For crafters running factories together: one player starts a group and hands
// out its join code (CG-XXXXXX); each member picks what the group can see —
// component locations from My Components, inventory folders or single items
// from My Inventory. Shared stock is read-only for everyone else; the Group
// stock grid says who holds what, and where. Members show only by the name they
// chose for the group. All state is server-side (api/crafting_groups.php, shared
// with the website), and the server checks membership on every read.

const cgState = { groups: [], defaultName: '', current: 0, data: null, view: 'components', q: '', picker: null, busy: false };
const CG_PICK_KEY = 'cg-group';

const cgAgo = (ts) => (ts ? fmtAgo(new Date(ts * 1000).toISOString()) : '');

async function cgPost(data) {
  const res = await apiFetch('POST', 'api/crafting_groups.php', { data });
  if (!res.ok) { toast(res.error || 'Something went wrong', false); return null; }
  return res.data || {};
}

function cgShowEmpty(html) {
  $('#cg-grid').hidden = true;
  $('#cg-body').innerHTML = '';
  $('#cg-empty').innerHTML = html;
  $('#cg-empty').hidden = false;
}

// the group-only header buttons follow whether a group is open (and whether it's mine)
function cgSyncHead() {
  const g = cgState.data && cgState.data.group;
  $('#cg-share-open').hidden = !g;
  $('#cg-members-open').hidden = !g;
  $('#cg-invite-open').hidden = !(g && g.owner);
  $('#cg-view').hidden = !g;
  $('#cg-search').hidden = !g;
  const sel = $('#cg-group');
  sel.hidden = cgState.groups.length < 2;
  sel.innerHTML = cgState.groups.map((x) => `<option value="${x.id}">${escapeHtml(x.name)}</option>`).join('');
  if (g) sel.value = String(g.id);
}

async function loadCraftGroups(force = false) {
  if (!powerTools()) {
    cgState.groups = []; cgState.data = null;
    cgSyncHead();
    $('#cg-members-strip').hidden = true;
    $('#cg-status').textContent = '';
    cgShowEmpty('Crafting Groups is one of the Advanced tools — turn them on in <b>Settings</b>.');
    return;
  }
  if (cgState.busy) return;
  cgState.busy = true;
  $('#cg-loading').hidden = false;
  $('#cg-empty').hidden = true;
  let res;
  try { res = await apiFetch('GET', 'api/crafting_groups.php'); } catch (e) { res = { ok: false, error: String(e) }; }
  if (!res.ok || !res.data || !Array.isArray(res.data.groups)) {
    cgState.busy = false;
    $('#cg-loading').hidden = true;
    cgShowEmpty(escapeHtml(/404|not found/i.test(String(res.error || '')) ? 'Crafting Groups needs the latest swgtracker.com update.' : `Error: ${res.error || 'failed to load your groups'}`));
    return;
  }
  cgState.groups = res.data.groups;
  cgState.defaultName = res.data.default_name || '';
  if (!cgState.groups.length) {
    cgState.busy = false;
    $('#cg-loading').hidden = true;
    cgState.data = null; cgState.current = 0;
    cgSyncHead();
    $('#cg-members-strip').hidden = true;
    $('#cg-status').textContent = '';
    cgShowEmpty('No crafting groups yet — <b>New Group</b> to start one and hand out its code, or <b>Join</b> with a code from a friend.');
    return;
  }
  let want = cgState.current;
  if (!want) { try { want = Number(localStorage.getItem(CG_PICK_KEY)) || 0; } catch (_) { /* ignore */ } }
  if (!cgState.groups.some((g) => g.id === want)) want = cgState.groups[0].id;
  await cgOpen(want, force);
  cgState.busy = false;
}

async function cgOpen(id) {
  cgState.current = id;
  try { localStorage.setItem(CG_PICK_KEY, String(id)); } catch (_) { /* ignore */ }
  $('#cg-loading').hidden = false;
  let res;
  try { res = await apiFetch('GET', 'api/crafting_groups.php', { params: { id } }); } catch (e) { res = { ok: false, error: String(e) }; }
  $('#cg-loading').hidden = true;
  if (!res.ok || !res.data || !res.data.group) {
    cgState.data = null;
    cgSyncHead();
    cgShowEmpty(escapeHtml(`Error: ${res.error || 'failed to load the group'}`));
    return;
  }
  cgState.data = res.data;
  renderCraftGroup();
}

function cgMembersStrip() {
  const d = cgState.data;
  const strip = $('#cg-members-strip');
  strip.hidden = false;
  strip.innerHTML = `<span class="cg-strip-label">${escapeHtml(d.group.name)}</span>` + d.members.map((m) => {
    const tip = m.shares ? `Shares ${m.shares} location${m.shares === 1 ? '' : 's'}, folder${m.shares === 1 ? '' : 's'} or item${m.shares === 1 ? '' : 's'}` : 'Not sharing anything yet';
    return `<span class="cg-chip${m.shares ? '' : ' is-idle'}" title="${escapeHtml(tip)}">${m.owner ? '<i class="fa-solid fa-crown" title="Owner"></i> ' : ''}${escapeHtml(m.name)}${m.me ? ' <span class="cg-you">you</span>' : ''}</span>`;
  }).join('');
}

function cgRows() {
  const d = cgState.data;
  const list = cgState.view === 'inventory' ? d.inventory : d.components;
  const q = cgState.q.trim().toLowerCase();
  return list.filter((r) => !q || `${r.item} ${r.holder} ${r.where || ''} ${r.planet || ''} ${r.vendor || ''} ${r.folder || ''}`.toLowerCase().includes(q))
    .sort((a, b) => a.item.localeCompare(b.item) || a.holder.localeCompare(b.holder));
}

function renderCraftGroup() {
  const d = cgState.data;
  if (!d) return;
  cgSyncHead();
  cgMembersStrip();
  document.querySelectorAll('#cg-view .seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.cgview === cgState.view));
  const inv = cgState.view === 'inventory';
  const all = inv ? d.inventory : d.components;
  const rows = cgRows();
  const holders = new Set(all.map((r) => r.holder_id)).size;
  $('#cg-status').textContent = all.length
    ? `${fmtNum(rows.length)} of ${fmtNum(all.length)} ${inv ? 'items' : 'stacks'} · shared by ${fmtNum(holders)} member${holders === 1 ? '' : 's'}`
    : '';
  if (!all.length) {
    const anyShared = d.members.some((m) => m.shares);
    cgShowEmpty(anyShared
      ? `No shared ${inv ? 'inventory' : 'components'} yet — <b>What I share</b> picks what the group can see from your ${inv ? 'inventory' : 'component locations'}.`
      : 'Nothing shared yet — <b>What I share</b> picks the component locations and inventory this group can see.');
    return;
  }
  if (!rows.length) { cgShowEmpty('Nothing matches that search.'); return; }
  $('#cg-empty').hidden = true;
  $('#cg-grid').hidden = false;
  $('#cg-head').innerHTML = inv
    ? '<th class="col-name">Item</th><th class="col-num">Stocked</th><th class="col-text">Held by</th><th class="col-text">Vendor</th><th class="col-text">Folder</th><th>Updated</th>'
    : '<th class="col-name">Item</th><th class="col-num">Units</th><th>Quality</th><th class="col-text">Held by</th><th class="col-text">Where</th><th>Updated</th>';
  // an item held by several members (or in several places) shows the group total on its first row
  const totals = new Map();
  for (const r of rows) {
    const t = totals.get(r.item) || { n: 0, sum: 0 };
    t.n += 1; t.sum += Math.max(0, inv ? r.stocked : r.units);   // an oversold (negative) row adds nothing
    totals.set(r.item, t);
  }
  let prev = null;
  $('#cg-body').innerHTML = rows.map((r) => {
    const t = totals.get(r.item);
    const first = r.item !== prev;
    prev = r.item;
    const name = first
      ? `<b>${escapeHtml(r.item)}</b>${t.n > 1 ? `<div class="settings-sub">Group total ${fmtNum(t.sum)}</div>` : ''}`
      : `<span class="text-muted">${escapeHtml(r.item)}</span>`;
    const upd = `<span title="${escapeHtml(r.updated ? new Date(r.updated * 1000).toLocaleString() : '')}">${escapeHtml(cgAgo(r.updated))}</span>`;
    if (inv) {
      return `<tr${first ? '' : ' class="cg-cont"'}><td class="col-name">${name}</td><td class="col-num">${fmtNum(r.stocked)}</td>
        <td class="col-text">${escapeHtml(r.holder)}</td><td class="col-text">${escapeHtml(r.vendor) || '<span class="text-muted">—</span>'}</td>
        <td class="col-text">${escapeHtml(r.folder) || '<span class="text-muted">—</span>'}</td><td>${upd}</td></tr>`;
    }
    const crate = r.crate_size ? `<div class="settings-sub">crates of ${fmtNum(r.crate_size)}</div>` : '';
    return `<tr${first ? '' : ' class="cg-cont"'}><td class="col-name">${name}</td><td class="col-num">${fmtNum(r.units)}${crate}</td>
      <td>${r.quality != null ? fmtNum(r.quality) : '<span class="text-muted">—</span>'}</td>
      <td class="col-text">${escapeHtml(r.holder)}</td>
      <td class="col-text">${escapeHtml(r.where)}${r.planet ? `<div class="settings-sub">${escapeHtml(r.planet)}</div>` : ''}</td><td>${upd}</td></tr>`;
  }).join('');
}

// ---- New / Join -------------------------------------------------------------

function cgMyNameGuess() {
  const g = cgState.groups.find((x) => x.my_name);
  return g ? g.my_name : cgState.defaultName;
}

function cgOpenNew() {
  $('#cg-new-name').value = '';
  $('#cg-new-me').value = cgMyNameGuess();
  $('#cg-new-modal').hidden = false;
  $('#cg-new-name').focus();
}

async function cgSaveNew() {
  const name = $('#cg-new-name').value.trim(), me = $('#cg-new-me').value.trim();
  if (!name) { toast('Give the group a name', false); return; }
  if (!me) { toast('Pick a name the group will see you as', false); return; }
  const out = await cgPost({ action: 'create', name, display_name: me });
  if (!out) return;
  $('#cg-new-modal').hidden = true;
  cgState.current = out.id;
  await loadCraftGroups(true);
  cgOpenInvite();
}

function cgOpenJoin() {
  $('#cg-join-code').value = '';
  $('#cg-join-me').value = cgMyNameGuess();
  $('#cg-join-modal').hidden = false;
  $('#cg-join-code').focus();
}

async function cgSaveJoin() {
  const code = $('#cg-join-code').value.trim(), me = $('#cg-join-me').value.trim();
  if (!code) { toast('Paste the join code — like CG-7KQ2MX', false); return; }
  if (!me) { toast('Pick a name the group will see you as', false); return; }
  const out = await cgPost({ action: 'join', code, display_name: me });
  if (!out) return;
  $('#cg-join-modal').hidden = true;
  toast(out.status === 'already' ? `You're already in ${out.name}` : `Joined ${out.name} — pick what you share under What I share`);
  cgState.current = out.id;
  loadCraftGroups(true);
}

// ---- Invite (owner) ---------------------------------------------------------

function cgOpenInvite() {
  const g = cgState.data && cgState.data.group;
  if (!g || !g.owner) return;
  $('#cg-invite-name').textContent = g.name;
  $('#cg-invite-code').textContent = g.code || '';
  $('#cg-invite-modal').hidden = false;
}

async function cgRenewCode() {
  const g = cgState.data && cgState.data.group;
  if (!g) return;
  const out = await cgPost({ action: 'new_code', id: g.id });
  if (!out) return;
  g.code = out.code;
  $('#cg-invite-code').textContent = out.code;
  toast('New code made — the old one no longer works');
}

// ---- What I share -----------------------------------------------------------

async function cgOpenShare() {
  const g = cgState.data && cgState.data.group;
  if (!g) return;
  $('#cg-share-name').textContent = g.name;
  $('#cg-share-body').innerHTML = '<div class="grid-loading"><span class="spinner"></span> Loading…</div>';
  $('#cg-share-modal').hidden = false;
  let res;
  try { res = await apiFetch('GET', 'api/crafting_groups.php', { params: { id: g.id, picker: 1 } }); } catch (e) { res = { ok: false, error: String(e) }; }
  if (!res.ok || !res.data) { $('#cg-share-body').innerHTML = `<div class="empty-state is-compact">${escapeHtml(res.error || 'Couldn’t load your stock')}</div>`; return; }
  cgState.picker = res.data;
  cgRenderShare();
}

// every folder id under a set of folders (inclusive)
function cgFolderTree(folders, roots) {
  const kids = new Map();
  for (const f of folders) { const p = f.parent_id || 0; if (!kids.has(p)) kids.set(p, []); kids.get(p).push(f.id); }
  const out = new Set();
  const stack = [...roots];
  while (stack.length) { const id = stack.pop(); if (out.has(id)) continue; out.add(id); (kids.get(id) || []).forEach((k) => stack.push(k)); }
  return out;
}

function cgRenderShare() {
  const p = cgState.picker;
  const has = (kind, id) => p.shares.some((s) => s.kind === kind && s.ref_id === id);
  const box = (kind, id, label, sub) => `<label class="cg-pick"><input type="checkbox" class="form-check-input" data-cgkind="${kind}" data-cgref="${id}"${has(kind, id) ? ' checked' : ''}>
    <span class="cg-pick-name">${label}</span>${sub ? `<span class="cg-pick-sub">${sub}</span>` : ''}</label>`;

  const locs = p.locations.map((l) => box('cmp_loc', l.id, escapeHtml(l.name),
    escapeHtml([l.planet, `${fmtNum(l.stacks)} stack${l.stacks === 1 ? '' : 's'}`].filter(Boolean).join(' · ')))).join('')
    + (p.unsorted || has('cmp_loc', 0) ? box('cmp_loc', 0, 'Unsorted parts', `${fmtNum(p.unsorted)} stack${p.unsorted === 1 ? '' : 's'} with no location`) : '');

  // folders as a tree, children indented under their parent
  const byParent = new Map();
  for (const f of p.folders) { const k = f.parent_id || 0; if (!byParent.has(k)) byParent.set(k, []); byParent.get(k).push(f); }
  const inFolder = new Map();
  for (const i of p.items) if (i.group_id) inFolder.set(i.group_id, (inFolder.get(i.group_id) || 0) + 1);
  const seen = new Set();
  const walk = (pid, depth) => (byParent.get(pid) || []).map((f) => {
    if (seen.has(f.id)) return '';
    seen.add(f.id);
    const n = inFolder.get(f.id) || 0;
    return `<div class="cg-pick-indent" style="--cg-depth:${depth}">${box('inv_folder', f.id, `<i class="fa-regular fa-folder"></i> ${escapeHtml(f.name)}`, `${fmtNum(n)} item${n === 1 ? '' : 's'}`)}</div>`
      + walk(f.id, depth + 1);
  }).join('');
  const folders = walk(0, 0);

  $('#cg-share-body').innerHTML = `
    <div class="cg-share-sec">
      <div class="cg-share-head"><i class="fa-solid fa-gears"></i> Component locations <span class="settings-sub">from My Components</span></div>
      ${locs || '<div class="empty-state is-compact">No component locations yet — add them on <b>My Components</b>.</div>'}
    </div>
    <div class="cg-share-sec">
      <div class="cg-share-head"><i class="fa-solid fa-warehouse"></i> Inventory folders <span class="settings-sub">subfolders come along</span></div>
      ${folders || '<div class="empty-state is-compact">No inventory folders — share single items below, or make folders on <b>My Inventory</b>.</div>'}
    </div>
    <div class="cg-share-sec">
      <div class="cg-share-head"><i class="fa-solid fa-box"></i> Single items
        <input id="cg-item-filter" type="text" class="form-control filter-input cg-item-filter" placeholder="Find an item..."></div>
      <div id="cg-item-list" class="cg-item-list">${p.items.map((i) => `<div class="cg-item-row" data-cgname="${escapeHtml(i.name.toLowerCase())}">${box('inv_item', i.id, escapeHtml(i.name), `${fmtNum(i.stocked)} stocked`)}</div>`).join('')
        || '<div class="empty-state is-compact">No inventory items yet.</div>'}</div>
    </div>`;
  cgSyncItemLocks();
}

// items inside a ticked folder are shared already — show them ticked and locked
function cgSyncItemLocks() {
  const p = cgState.picker;
  const roots = [...document.querySelectorAll('#cg-share-body input[data-cgkind="inv_folder"]:checked')].map((x) => Number(x.dataset.cgref));
  const covered = cgFolderTree(p.folders, roots);
  const folderOf = new Map(p.items.map((i) => [i.id, i.group_id]));
  document.querySelectorAll('#cg-share-body input[data-cgkind="inv_item"]').forEach((cb) => {
    const lock = covered.has(folderOf.get(Number(cb.dataset.cgref)));
    if (lock && !cb.disabled) { cb.dataset.cgwas = cb.checked ? '1' : '0'; cb.checked = true; }
    if (!lock && cb.disabled) cb.checked = cb.dataset.cgwas === '1';
    cb.disabled = lock;
    cb.closest('.cg-pick').title = lock ? 'In a folder you share' : '';
  });
}

async function cgSaveShare() {
  const g = cgState.data && cgState.data.group;
  if (!g || !cgState.picker) return;
  const shares = [...document.querySelectorAll('#cg-share-body input[data-cgkind]:checked:not(:disabled)')]
    .map((cb) => ({ kind: cb.dataset.cgkind, ref_id: Number(cb.dataset.cgref) }));
  const out = await cgPost({ action: 'share', id: g.id, shares });
  if (!out) return;
  $('#cg-share-modal').hidden = true;
  toast(out.shares ? `Sharing ${out.shares} thing${out.shares === 1 ? '' : 's'} with ${g.name}` : `You're not sharing anything with ${g.name}`);
  cgOpen(g.id);
}

// ---- Members ----------------------------------------------------------------

function cgRenderMembers() {
  const d = cgState.data;
  const owner = d.group.owner;
  $('#cg-members-list').innerHTML = d.members.map((m) => `<div class="cg-member">
      <span class="cg-member-name">${m.owner ? '<i class="fa-solid fa-crown" title="Owner"></i> ' : ''}${escapeHtml(m.name)}${m.me ? ' <span class="cg-you">you</span>' : ''}</span>
      <span class="cg-pick-sub">${m.shares ? `shares ${fmtNum(m.shares)}` : 'not sharing yet'}</span>
      ${owner && !m.me ? `<button class="btn btn-icon btn-sm" data-cgremove="${m.id}" title="Remove ${escapeHtml(m.name)} from the group — what they shared goes with them"><i class="fa-solid fa-user-minus"></i></button>` : ''}
    </div>`).join('');
}

function cgOpenMembers() {
  const d = cgState.data;
  if (!d) return;
  cgRenderMembers();
  $('#cg-rename-wrap').hidden = !d.group.owner;
  $('#cg-rename').value = d.group.name;
  $('#cg-myname').value = d.group.my_name || '';
  $('#cg-leave').innerHTML = d.group.owner ? '<i class="fa-solid fa-trash-can"></i> Delete group' : '<i class="fa-solid fa-right-from-bracket"></i> Leave group';
  $('#cg-members-modal').hidden = false;
}

async function cgSaveMembers() {
  const g = cgState.data.group;
  const me = $('#cg-myname').value.trim(), name = $('#cg-rename').value.trim();
  if (!me) { toast('Pick a name the group will see you as', false); return; }
  if (g.owner && !name) { toast('Give the group a name', false); return; }
  if (me !== g.my_name && !(await cgPost({ action: 'set_name', id: g.id, display_name: me }))) return;
  if (g.owner && name !== g.name && !(await cgPost({ action: 'rename', id: g.id, name }))) return;
  $('#cg-members-modal').hidden = true;
  toast('Saved');
  loadCraftGroups(true);
}

async function cgLeave() {
  const g = cgState.data.group;
  const ok = g.owner
    ? await confirmDialog({ title: 'Delete group?', message: `Delete ${g.name} for everyone? Members stop seeing each other's stock — nobody's components or inventory are touched.`, confirmLabel: 'Delete group' })
    : await confirmDialog({ title: 'Leave group?', message: `Leave ${g.name}? The group stops seeing what you shared.`, confirmLabel: 'Leave' });
  if (!ok || !(await cgPost({ action: g.owner ? 'delete' : 'leave', id: g.id }))) return;
  $('#cg-members-modal').hidden = true;
  toast(g.owner ? `${g.name} deleted` : `You left ${g.name}`);
  cgState.current = 0;
  try { localStorage.removeItem(CG_PICK_KEY); } catch (_) { /* ignore */ }
  loadCraftGroups(true);
}

async function cgRemoveMember(id) {
  const d = cgState.data;
  const m = d.members.find((x) => x.id === id);
  if (!m || !(await confirmDialog({ title: 'Remove member?', message: `Remove ${m.name} from ${d.group.name}? What they shared goes with them.`, confirmLabel: 'Remove' }))) return;
  if (!(await cgPost({ action: 'remove_member', id: d.group.id, member: id }))) return;
  toast(`${m.name} removed`);
  d.members = d.members.filter((x) => x.id !== id);
  cgRenderMembers();
  cgOpen(d.group.id);
}

function initCraftGroups() {
  if (!$('#page-cgroups')) return;
  $('#cg-group').addEventListener('change', (e) => cgOpen(Number(e.target.value)));
  $('#cg-view').addEventListener('click', (e) => {
    const b = e.target.closest('[data-cgview]');
    if (!b) return;
    cgState.view = b.dataset.cgview;
    renderCraftGroup();
  });
  $('#cg-search').addEventListener('input', (e) => { cgState.q = e.target.value; renderCraftGroup(); });
  $('[data-refresh="cgroups"]').addEventListener('click', () => loadCraftGroups(true));
  $('#cg-new-open').addEventListener('click', cgOpenNew);
  $('#cg-join-open').addEventListener('click', cgOpenJoin);
  $('#cg-invite-open').addEventListener('click', cgOpenInvite);
  $('#cg-share-open').addEventListener('click', cgOpenShare);
  $('#cg-members-open').addEventListener('click', cgOpenMembers);
  $('#cg-invite-copy').addEventListener('click', () => copyTextToClipboard($('#cg-invite-code').textContent, `Copied ${$('#cg-invite-code').textContent}`));
  $('#cg-invite-renew').addEventListener('click', cgRenewCode);
  $('#cg-leave').addEventListener('click', cgLeave);
  $('#cg-members-list').addEventListener('click', (e) => {
    const b = e.target.closest('[data-cgremove]');
    if (b) cgRemoveMember(Number(b.dataset.cgremove));
  });
  $('#cg-share-body').addEventListener('change', (e) => { if (e.target.dataset.cgkind === 'inv_folder') cgSyncItemLocks(); });
  $('#cg-share-body').addEventListener('input', (e) => {
    if (e.target.id !== 'cg-item-filter') return;
    const q = e.target.value.trim().toLowerCase();
    document.querySelectorAll('#cg-item-list .cg-item-row').forEach((r) => { r.hidden = !!q && !r.dataset.cgname.includes(q); });
  });
  for (const [modal, save, cancel] of [['#cg-new-modal', cgSaveNew, '#cg-new-cancel'], ['#cg-join-modal', cgSaveJoin, '#cg-join-cancel'],
    ['#cg-invite-modal', null, '#cg-invite-close'], ['#cg-share-modal', cgSaveShare, '#cg-share-cancel'], ['#cg-members-modal', cgSaveMembers, '#cg-members-cancel']]) {
    const m = $(modal);
    $(cancel).addEventListener('click', () => { m.hidden = true; });
    bindBackdropClose(m, () => { m.hidden = true; });
    m.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') m.hidden = true;
      else if (save && e.key === 'Enter' && e.target.tagName === 'INPUT' && e.target.type === 'text' && e.target.id !== 'cg-item-filter') save();
    });
  }
  $('#cg-new-save').addEventListener('click', cgSaveNew);
  $('#cg-join-save').addEventListener('click', cgSaveJoin);
  $('#cg-share-save').addEventListener('click', cgSaveShare);
  $('#cg-members-save').addEventListener('click', cgSaveMembers);
}

initCraftGroups();
