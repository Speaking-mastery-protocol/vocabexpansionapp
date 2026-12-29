/***** Phone app: connects js/offline.js to the screens, shows sync status, and handles installing *****/
const OFF = createOffline({
  storage: localStorage,
  send: (action, params) => serverCall(action, params),
  online: () => navigator.onLine,
  hold: () => !!S.run,                 /* nothing is sent in the middle of a session */
  today: () => todayLocal(),
  onChange: dataChanged => { syncPill(); if (dataChanged) afterSync(); },
  onAuth: message => {
    if (/expired/i.test(message)) logout(true); /* work that has not synced stays on the phone */
    else toast(message);
  }
});

function syncPill() {
  if (S.role !== 'learner') return;
  const s = OFF.status(), n = s.pending;
  if (s.syncing && n) return setPill('saving', 'Syncing…');
  if (!navigator.onLine || s.problem === 'offline') return setPill('offline', n ? 'Offline · saved' : 'Offline');
  if (n) return setPill('offline', 'Waiting to sync');
  setPill('saved', 'Synced');
}

/* True while the learner is typing or in a window, so a sync never clears what they are doing */
const midEdit = () => !!S.run || TOUR.active || !$('#modal').classList.contains('hidden')
  || !!$('#main form') || (S.view === 'rules') || /^(INPUT|TEXTAREA|SELECT)$/.test((document.activeElement || {}).tagName || '');

let lastView = '';
function afterSync() {
  if (S.role !== 'learner' || !OFF.ready()) return;
  const v = OFF.view(), sig = JSON.stringify(v);
  S.data = v;
  if (sig !== lastView && !midEdit()) renderView();
  lastView = sig;
  showRejected();
}

/* Tells the learner about changes the server could not accept, with their content so they can redo them */
function showRejected() {
  if (S.run || TOUR.active || !$('#modal').classList.contains('hidden')) return;
  const list = OFF.takeRejected();
  if (!list.length) return;
  $('#sheet').innerHTML = `<div class="rowb"><p class="eyebrow" style="margin:0">Sync</p>
      <button class="ghost" data-act="closeModal" aria-label="Close">✕</button></div>
    <p class="prompt" style="font-size:26px;margin-top:14px">${list.length === 1 ? 'One change could not be saved' : 'Some changes could not be saved'}</p>
    ${list.map(r => `<div class="panel" style="margin:10px 0 0"><strong>${esc(r.what)}</strong><p class="muted small" style="margin:4px 0 0">${esc(r.why)}</p></div>`).join('')}
    <div class="rowb end" style="margin-top:20px"><button class="primary" data-act="closeModal">Got it</button></div>`;
  $('#modal').classList.remove('hidden');
}

/* Waits a few seconds at most for fresh data; on a poor connection the session starts from the phone's copy */
const freshen = () => navigator.onLine ? Promise.race([OFF.sync(), new Promise(r => setTimeout(r, 8000))]) : Promise.resolve();

const historyNote = () => !isAdmin() && S.data && S.data.trimmed
  ? `<p class="info">Showing the last ${OFFLINE_KEEP} sessions saved on this phone. Older ones appear when you are connected.</p>` : '';

async function okToSignOut() {
  if (S.role !== 'learner') return true;
  if (OFF.pending() && navigator.onLine) {
    setBusy(true);
    try { await freshen(); } finally { setBusy(false); }
  }
  if (S.role !== 'learner') return false; /* the sync found the sign-in had expired */
  if (OFF.pending()) return confirm('Some of your work has not synced yet. It stays on this phone and syncs the next time you sign in here. Sign out?');
  if (!navigator.onLine) return confirm('You are offline. You will need a connection to sign in again. Sign out?');
  return true;
}

/* ---------- Installing ---------- */
let installPrompt = null;
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
function installButtons() {
  const can = !standalone() && (!!installPrompt || isIOS());
  $('#installLogin').classList.toggle('hidden', !can);
  $('#installTop').classList.toggle('hidden', !can || isAdmin());
}
async function install() {
  if (installPrompt) {
    const p = installPrompt; installPrompt = null;
    p.prompt(); await p.userChoice; installButtons();
    return;
  }
  $('#sheet').innerHTML = `<div class="rowb"><p class="eyebrow" style="margin:0">Install on iPhone or iPad</p>
      <button class="ghost" data-act="closeModal" aria-label="Close">✕</button></div>
    <ol class="steps"><li>Open this page in Safari.</li><li>Tap the <b>Share</b> button. On some iPhones it is inside the <b>•••</b> menu.</li>
      <li>Choose <b>Add to Home Screen</b>, then <b>Add</b>.</li><li>Open the app from your home screen and sign in there while you are connected.</li></ol>
    <div class="rowb end" style="margin-top:20px"><button class="primary" data-act="closeModal">Got it</button></div>`;
  $('#modal').classList.remove('hidden');
}

/* ---------- Start-up, called by boot() in index.html ---------- */
let shownDay = '';
function mobileBoot() {
  shownDay = todayLocal();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installPrompt = e; installButtons(); });
  window.addEventListener('appinstalled', () => { installPrompt = null; installButtons(); });
  installButtons();
  document.addEventListener('click', e => { if (e.target.closest && e.target.closest('[data-install]')) install(); });
  $('#pill').onclick = async () => {
    if (S.role !== 'learner') return;
    await OFF.sync();
    if (S.role !== 'learner') return;
    const s = OFF.status();
    toast(s.pending ? 'Your work is saved on this phone. It will sync when the connection is back.'
      : s.problem === 'offline' || !navigator.onLine ? 'You are offline. Everything you did before is synced.' : 'Everything is synced.');
  };
  window.addEventListener('online', () => { if (S.role === 'learner') OFF.sync(); });
  window.addEventListener('offline', syncPill);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden || S.role !== 'learner') return;
    if (shownDay !== todayLocal()) { shownDay = todayLocal(); afterSync(); } /* a new day reopens the decks */
    OFF.refresh();
  });
  setInterval(() => { if (S.role === 'learner') OFF.tick(); }, 30000);
}
