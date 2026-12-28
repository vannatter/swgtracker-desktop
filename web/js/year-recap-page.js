// My 2026 — the year in review (js/year-recap.js, the same file the website runs): the
// Home page's card, which opens it in a dialog, and its own page.
// Pictures copy and save through the shell when the webview can't (shareHost, resource.js).
let yrPage = null;
let yrCard = false;
function yearRecapHost() {
  const host = shareHost();
  return {
    api: (method, endpoint, opts) => apiFetch(method, endpoint, opts || {}),
    toast,
    copyImage: host.copyImage,
    saveImage: host.saveImage,
    bottom: 24,
    openSales: () => showPage('sales'),
  };
}
function loadYearRecap() {
  if (yrPage) { yrPage.reload(); return; }
  yrPage = SWGTYearRecap.mount(document.getElementById('yr-root'), yearRecapHost());
}
// with Home's first load; again only if there was nothing to show yet
async function homeRecapLoad() {
  const el = document.getElementById('home-recap');
  if (!srvPageOn('recap')) { el.hidden = true; return; }
  if (yrCard && !el.hidden) return;
  yrCard = true;
  await SWGTYearRecap.card(el, yearRecapHost());
}
