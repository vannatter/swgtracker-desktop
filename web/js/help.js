/* In-product help topics.

   Help is DATA, not markup. Every topic is markdown source that renderHelpBody
   turns into HTML here. Today the topics ship in the bundle (HELP below); the
   seam for serving them from the API instead is helpRemote — see the note above
   helpTopic().

   Because the endgame is a wiki on the web side where USERS write these, the
   renderer never trusts a topic body. This webview holds a live pywebview
   bridge (config writes, folder pickers), so HTML injected through a help topic
   would be code execution, not a nuisance popup. Two rules keep that shut:
   escape the whole source FIRST and only then apply markdown to the escaped
   text, and support no construct that can carry a URL. There are deliberately
   no links — help describes the page you're already on. */

const HELP = {
  'mail-directories': {
    title: 'Setting up your SWG mail folders',
    summary: "SWG doesn't write mail to disk until you run /mailsave in-game.",
    body: `
SWG keeps your mail on the server, not on your PC. Nothing appears on disk —
and there's nothing for this app to read — until you export it from inside the
game with **/mailsave**. That export is per-character, which is why each folder
below is tied to one character.

## Exporting a character's mail

1. Log in as the character whose mail you want tracked.
2. Type \`/mailsave\` in the chat box and press Enter.
3. It tells you how many mails it's saving — something like **300 mails**. They
   get written out in the background, and a full mailbox takes several minutes.
   Don't expect it to finish while you watch.
4. Run \`/mailsave\` again whenever you want to check on it. The number it reports
   is how many are **left** — 300, then 250, and so on down.
5. When it's finished it says it **saved successfully**, and tells you the folder
   it wrote to. That folder is exactly what goes in the box below, so it's worth
   not missing.
6. Repeat for each character. \`/mailsave\` only ever exports the character that
   ran it.

## Pointing the app at the folder

Pick the character in the dropdown, then paste the folder from that “saved
successfully” message, or use the folder button to browse to it.

### If you missed the message

You can find the folder yourself — it's named \`mail_\` followed by the character
name, somewhere under the \`profiles\` folder inside your SWG install. The exact
path isn't the same on every machine, so don't go looking for a specific one:
start at your SWG install, open \`profiles\`, and keep opening folders until you
see the \`mail_\` ones. That's the level you want.

**On the x64 client** (most Restoration players): the game writes into the
\`x64\` folder inside your install, so the path looks like
\`C:\\SWG Restoration\\x64\\profiles\\<login>\\<server>\\mail_Character\`.
If your \`mail_\` folders seem stale or missing, check under \`x64\` first.

If there are no \`mail_\` folders anywhere, either \`/mailsave\` hasn't run for
any character yet, or it's still working — give it a few minutes and look again.

## Keeping it current

\`/mailsave\` exports what's in the mailbox at that moment — it isn't a live
feed. Run it again whenever mail you want tracked has come in. With mail
monitoring on, the app notices the new files and uploads them on its own.
`,
  },

  'scanner': {
    title: 'Scanning resources out of the game',
    summary: 'Point the scan area at an Examine window once, then one hotkey reads the stats for you.',
    body: `
The scanner reads a resource's stats straight off the screen, so you don't have
to type them in. You line up a scan area over the game's **Examine** window
once, and from then on a single hotkey grabs whatever is inside it, reads the
text, and queues it here for review — even while the game has focus.

It reads **resources only** for now: the Examine window, and the Veteran Reward
crate's confirmation window. Vendor and item screens aren't read yet.

Prefer to be shown round? Press **How it works** on the Scanner page for a
short walkthrough.

## One-time setup

1. Open the Scanner page and press **Position scan area**. A dashed outline
   appears that always stays on top. This also switches the scan hotkey on.
2. In game, examine a resource so its stats window is open.
3. Drag the outline over the Examine window (or move the game window under it),
   and resize it to fit snugly around the name and stats.
4. Press **Test scan** to check the fit — a capture should land in the queue
   with the stats read out.
5. Press **Done**. The scanner reads that exact spot from now on.

## Day-to-day use

Examine a resource, press the scan hotkey (**ctrl+shift+x** unless you changed
it), and keep playing — each press captures one resource. **Scan now** on the
Scanner page does the same thing from inside the app. A second hotkey
(**ctrl+shift+a**) shows or hides the scan-area outline if you need to reposition
it. You'll hear a sound when a scan lands: the chosen success sound when text
was read, and a low error sound when something went wrong. Both can be changed
or turned off in Settings, under Scanner.

## Reviewing a capture

Captures pile up in the queue on the Scanner page. Each one shows the picture
the scanner took, the name, stats and quantity it read, and the closest matches
from the resource database — stats are matched exactly, so even a mangled name
usually finds the right resource.

- **Add to stockpile** — pick the match and press it. The scanned quantity is
  filled in for you, and you can change it. If the resource is already in your
  stockpile, it asks whether to add the scanned amount to what you have.
- **Edit** — OCR misread a digit or the name? Correct the name, stats or
  quantity by hand, then add it.
- **New spawn** — a fresh spawn isn't in the tracker yet, so there's nothing to
  match. This sends the capture to the **New spawn worklist**.
- **Discard** — drop the capture.

## New spawns

Open the **New spawn worklist** from the Scanner page (the button shows up once
something is in it). Pick each spawn's resource class and planets, then press
**Add to swgtracker** — it goes on the site for everyone straight away, marked
unverified until it's confirmed. **Copy SWGAide lines** gives you the same
spawns ready to paste into a SWGAide submit file.

## Filling in a SWGAide file

If SWGAide gives you a file with names and classes but no stats, press **Aide
file** and paste it in. Then, in game, select each resource from your Veteran
Reward crate and scan the confirmation window. Each scan fills in the matching
row by name, with no clicking. When the rows are filled, **Copy completed file**
gives you the whole file back with the stats in.

## A spawn that isn't on the site yet

When nothing matches, it's probably a fresh spawn. Press **New spawn** on the
capture: the Add resource dialog opens with the name, class, planet and stats
filled in from the scan. Check them, tick the planet(s) if needed, and press
**Add resource** — it goes on swgtracker for everyone right away, and the
capture closes. Cancel keeps the capture where it was.

Use SWGAide too? Tick **Also queue for SWGAide** in that dialog (it remembers
the setting). The spawn lands on the **New spawn worklist** (top right), where
**Copy SWGAide lines** gives you paste-ready lines for your SWGAide submit file.

## If a scan fails

- **The hotkey does nothing** — check **Enable the in-game hotkey** is on in
  Settings, under Scanner (positioning the scan area turns it on, but older
  setups may have it off). On Windows, if the game runs as administrator and the
  app doesn't, Windows can keep the key press from reaching the app — run them
  the same way, or use **Scan now**.
- **No text found** — the Examine window probably wasn't inside the outline.
  Show the outline and check the fit.
- **Capture blocked** — on a Mac, screen capture needs permission the first
  time: allow it under Privacy & Security, Screen Recording, then relaunch.
- **Wrong numbers** — OCR can misread a digit. The capture image is shown next
  to what was read, so a quick glance catches it, and **Edit** fixes it.
- **No match found** — it may be a new spawn the tracker hasn't seen yet. Use
  **New spawn**.

Scanning needs the built-in text recognition of Windows 10 or newer (or macOS).
Nothing extra to install.
`,
  },

  'mail-handling': {
    title: 'What happens to a mail after it uploads',
    summary: 'Choose whether processed mail files are kept, deleted, or moved aside.',
    body: `
Once a mail file has been read and uploaded, the app can leave it alone or clear
it out of the way. The mail itself is already safe on the server at that point —
this only decides what happens to the local file \`/mailsave\` wrote.

- **Keep it where it is** — nothing is touched. Your SWG mail folders grow over
  time, since \`/mailsave\` re-exports mail you've already uploaded.
- **Delete it** — the file is removed after a successful upload. This keeps the
  mail folders small and makes each \`/mailsave\` faster.
- **Move it to** — the file is moved to a folder you choose. Same tidiness as
  deleting, but the originals stay on disk. You have to pick the destination
  folder before this option can be selected.

The **compress it into a monthly zip** switch adds a copy of the file to
\`swgt_mail_archive_<year>-<month>.zip\` wherever the file ends up — the
watched mail folder for *Keep*, your chosen folder for *Move*. Each mail goes
into the archive for **its own month** (by the file's date, not today's), so
leftover files from earlier months settle into their proper archives on any
later sweep — the rotation tidies itself. Inside the zip, mails are grouped by
their source folder, so characters sharing a destination never clash.

On its own the zip is a backup — the loose file stays put. Tick **then remove
the original** to also drop the loose file, but only once it's verifiably in
the archive: every mail kept, at a small fraction of the disk space. Neither
switch applies to *Delete*, and both need app version 0.12.6 or newer — on
older shells the files are simply kept.

Uploads happen first either way, so a failed upload never loses a file.
`,
  },

  'stockpile-import': {
    title: 'Importing your stockpile from a CSV file',
    summary: 'Bring a spreadsheet of what you hold into My Stockpile in one go.',
    body: `
If you already keep your stockpile in a spreadsheet, you don't have to scan it
all again. Save the sheet as a **.csv** file (or copy the rows), then press
**Import** on My Stockpile.

## What the file needs

One resource per row, with its **name** and how many units you have. A class,
your cost per unit, notes and tags are picked up too if they're there. A header
row is optional, and commas, semicolons or tabs all work:

- \`Name, Class, Amount, My CPU\`
- \`Elonaxi, Polymer, 250000, 3\`
- \`Ostoriz, Corellian Steel, 1.2m,\`

Amounts can be written as \`1,200,000\`, \`1.2m\` or \`300k\`. A resource that
shows up twice in the file is added together.

## Steps

1. Choose the file or paste the rows.
2. Check which column is which. The guesses come from the header row; change
   any that are wrong. Name and Amount are required.
3. Decide what happens to resources already in your stockpile: **Replace** the
   amount (the file is what you hold now), **Add** to it, or **Leave** it alone.
   You can also put the new rows in a group and tag them.
4. Press **Preview**. Nothing is saved yet: every row shows whether it will be
   added, updated or moved off your wishlist, and which names couldn't be found.
5. Press **Import**.

## Names that don't match

Rows are matched by the resource's exact name. When two resources share a name,
the class column picks the right one, or you pick it in the preview. Names that
aren't on the site are skipped: **Copy missing names** puts them on the
clipboard so you can add them with Add resource and import again.

Every imported row gets the tag you chose (\`imported\` unless you changed it),
so a whole import can be found with the tag filter, selected and deleted if it
went wrong.

## Exporting

**Export my stockpile** in the same dialog saves My Stockpile as a CSV with the
same columns, so it opens in any spreadsheet and can be imported back. Net Worth
counts imported stock at eCPU, like anything else in My Stockpile.
`,
  },
};

/* Topics live in the help_topics table on swgtracker.com and are edited through
   admin/help_topics.php — that's the source of truth, and an edit reaches users
   on their next app start with no bundle deploy. HELP above is the offline
   fallback for a first run with no connection, so it's worth keeping roughly in
   step with the live copy but it doesn't have to be exact.

   Remote bodies go through the same escape-first rendering as local ones. Whoever
   edited the row is untrusted input as far as this renderer is concerned. */
let helpRemote = null;

/* Topics with a guided walkthrough get a button for it in the help dialog. The
   tour itself lives with its page (scanner.js) — this only maps topic → start. */
const HELP_TOURS = {
  scanner: () => (typeof scanTourStart === 'function' ? scanTourStart() : null),
};

function helpTopic(id) {
  return (helpRemote && helpRemote[id]) || HELP[id] || null;
}

/* Fire-and-forget on boot: the bundle copy is already usable, so a failure here
   costs nothing and must never block the UI. Public endpoint — help has to work
   before an API key is entered, which is exactly when someone needs the setup
   topics most. */
async function loadHelpTopics() {
  try {
    const res = await apiFetch('GET', 'api/help.php');
    const topics = res && res.ok && res.data && res.data.results;
    if (!Array.isArray(topics) || !topics.length) return;
    const next = {};
    topics.forEach((t) => {
      if (t && t.slug && t.title && t.body) next[t.slug] = t;
    });
    if (Object.keys(next).length) helpRemote = next;
  } catch (_) { /* offline or endpoint not deployed — the bundle copy stands */ }
}

// The hover summary for a [data-help] element — initTooltips() pulls this.
function helpSummary(id) {
  const topic = helpTopic(id);
  return topic ? `${topic.summary}\nClick for the full guide.` : '';
}

// Inline markdown, applied to ALREADY-ESCAPED text. Nothing here can introduce a
// URL: code spans and bold only.
function helpInline(escaped) {
  return escaped
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
}

/* Markdown subset -> HTML: "## " headings, "1. " steps, "- " bullets, and blank-
   line-separated paragraphs. Everything else is literal text. Each line is
   escaped before it's matched, so a body full of angle brackets renders as the
   characters the author typed. */
function renderHelpBody(src) {
  // topics are written for Restoration: on another game server a paragraph that
  // names Restoration (its x64 install path, its rules) is left out
  if (typeof srvIsResto === 'function' && !srvIsResto()) {
    src = String(src || '').split(/\n\s*\n/).filter((p) => !/Restoration/.test(p)).join('\n\n');
  }
  const out = [];
  let list = null; // { tag: 'ol' | 'ul', items: [] }
  let para = [];

  const flushList = () => {
    if (!list) return;
    out.push(`<${list.tag}>${list.items.map((i) => `<li>${i}</li>`).join('')}</${list.tag}>`);
    list = null;
  };
  const flushPara = () => {
    if (!para.length) return;
    out.push(`<p>${helpInline(para.join(' '))}</p>`);
    para = [];
  };
  const pushItem = (tag, html) => {
    if (!list || list.tag !== tag) { flushList(); list = { tag, items: [] }; }
    list.items.push(html);
  };

  String(src).split('\n').forEach((raw) => {
    const line = escapeHtml(raw.trim());
    if (!line) { flushPara(); flushList(); return; }
    let m;
    if ((m = line.match(/^(#{2,3})\s+(.*)$/))) {
      flushPara(); flushList();
      const tag = m[1].length === 2 ? 'h3' : 'h4'; // "##" section, "###" subsection
      out.push(`<${tag}>${helpInline(m[2])}</${tag}>`);
    } else if ((m = line.match(/^\d+\.\s+(.*)$/))) {
      flushPara();
      pushItem('ol', helpInline(m[1]));
    } else if ((m = line.match(/^[-*]\s+(.*)$/))) {
      flushPara();
      pushItem('ul', helpInline(m[1]));
    } else if (list) {
      // a wrapped continuation line belongs to the item above it
      list.items[list.items.length - 1] += ` ${helpInline(line)}`;
    } else {
      para.push(line);
    }
  });
  flushPara();
  flushList();
  return out.join('');
}

// Opens the topic dialog. Esc, the close button, and a backdrop click all close.
function openHelp(id) {
  const topic = helpTopic(id);
  const modal = $('#help-modal');
  if (!topic || !modal) return;
  $('#help-title').textContent = topic.title;
  $('#help-body').innerHTML = renderHelpBody(topic.body);
  $('#help-body').scrollTop = 0;
  const tourBtn = $('#help-tour');
  const startTour = HELP_TOURS[id];
  if (tourBtn) tourBtn.hidden = !startTour;
  modal.hidden = false;
  $('#help-body').focus(); // the scroll region, not the ✕ — see index.html

  const close = () => {
    modal.hidden = true;
    modal.removeEventListener('keydown', onKey);
    modal.removeEventListener('click', onBackdrop);
    $('#help-close').removeEventListener('click', close);
    if (tourBtn) tourBtn.removeEventListener('click', onTour);
  };
  const onTour = () => { close(); if (startTour) startTour(); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  const onBackdrop = (e) => { if (e.target === modal) close(); };
  modal.addEventListener('keydown', onKey);
  modal.addEventListener('click', onBackdrop);
  $('#help-close').addEventListener('click', close);
  if (tourBtn && startTour) tourBtn.addEventListener('click', onTour);
}

/* One delegated listener for every help icon in the app, present or future — a
   [data-help] attribute is the whole contract, so JS-rendered rows need no
   wiring. The hover summary rides the existing tooltip engine the same way. */
function initHelp() {
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-help]');
    if (!el) return;
    e.preventDefault();
    openHelp(el.dataset.help);
  });
  loadHelpTopics(); // not awaited — the bundle copy covers us until it lands
}
