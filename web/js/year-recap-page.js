// My 2026 — the year in review (js/year-recap.js, the same file the website runs): the Home
// page's card, which opens it in a dialog. Once hidden, the bell offers it back until the
// site says it's over (YR_HOME_UNTIL in the website's includes/year_recap.php).
// Pictures copy and save through the shell when the webview can't (shareHost, resource.js).
let yrHome = null;   // { active, hidden, year } from the site
function yearRecapHost() {
  const host = shareHost();
  return {
    api: (method, endpoint, opts) => apiFetch(method, endpoint, opts || {}),
    toast,
    copyImage: host.copyImage,
    saveImage: host.saveImage,
    openSales: () => showPage('sales'),
    onHome: (d) => { yrHome = d; renderBellPanel(); },
  };
}
// with every Home load, so a card hidden on the website goes here too
async function homeRecapLoad() {
  const el = document.getElementById('home-recap');
  if (!srvPageOn('recap')) { el.hidden = true; yrHome = null; return; }
  await SWGTYearRecap.card(el, yearRecapHost());
}
// the bell's row (app.js renderBellPanel)
function yearRecapBellRow() {
  if (!yrHome || !yrHome.active || !yrHome.hidden) return '';
  return `<div class="bell-item"><div class="bell-item-msg">Your ${safeInt(yrHome.year)} is here: your year in sales, told as a story.
      <div class="bell-item-go"><button class="btn btn-sm btn-outline-secondary" data-recap="show">Put it back on Home</button>
        <button class="btn btn-sm btn-outline-secondary" data-recap="open">Open</button></div></div></div>`;
}
async function yearRecapBellClick(what) {
  $('#bell-panel').hidden = true;
  if (what === 'open') { SWGTYearRecap.open(yearRecapHost()); return; }
  if (await SWGTYearRecap.restore(document.getElementById('home-recap'), yearRecapHost())) showPage('home');
}
