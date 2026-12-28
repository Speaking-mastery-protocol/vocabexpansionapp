/***** Assignments tab (admin). Phase 1: shared library, topics, decks, cards *****/
const ASG = {lib: null, deckId: null, cardMode: 'gallery', wiz: null};
const ASG_MAX = 10; /* matches MAX_CARDS on the server */

const asgToggle = (act, items, cur) => `<div class="asg-switch" role="group">${items.map(([k, l]) =>
  `<button class="${cur === k ? 'primary' : ''}" data-asg="${act}" data-id="${k}" aria-pressed="${cur === k}">${l}</button>`).join('')}</div>`;
const asgDialog = (title, body) => `<div class="rowb"><h2>${title}</h2>
  <button class="ghost" data-act="closeModal" aria-label="Close">✕</button></div><div style="margin-top:14px">${body}</div>`;
const asgDlgBtns = label => `<div class="rowb end" style="margin-top:18px">
  <button type="button" class="ghost" data-act="closeModal">Cancel</button>
  <button class="primary" type="submit">${label}</button></div>`;

async function asgLoad() {
  try { ASG.lib = await api('libData'); }
  catch (err) { toast(err.message); ASG.lib = {topics: [], decks: [], cards: []}; }
  renderView();
}

async function asgWrite(action, params, msg) {
  pill('saving', 'Saving…');
  try {
    await api(action, params);
    pill('saved', 'Saved');
    if (msg) toast(msg);
    ASG.lib = await api('libData');
    renderView();
    return true;
  } catch (err) {
    pill(err.offline ? 'offline' : 'error', err.offline ? 'Offline' : 'Error');
    toast(err.message);
    return false;
  }
}

function asgView() {
  if (!ASG.lib) { asgLoad(); return '<p class="muted">Loading…</p>'; }
  if (ASG.wiz) return asgWizard();
  if (ASG.deckId) return asgDeckView();
  return asgBoard();
}

/* Landing: Kanban board of topics, one column each, with a + at the bottom of every column */
function asgBoard() {
  const topics = ASG.lib.topics.slice().sort(byName);
  const cols = topics.map(t => {
    const ds = ASG.lib.decks.filter(d => d.TopicID === t.TopicID).sort(byName);
    const items = ds.map(d => `<button class="kcard" data-asg="openDeck" data-id="${d.DeckID}">
        <span class="front-sm" style="font-size:18px;display:block">${esc(d.Name)}</span>
        <span class="muted small block" style="margin-top:4px">${d.count} card${d.count === 1 ? '' : 's'}</span></button>`).join('');
    return `<div class="kcol asg-col">
      <div class="rowb" style="margin-bottom:6px"><strong class="asg-col-title">${esc(t.Name)}</strong>
        <span class="muted small">${ds.length}</span></div>
      ${items || '<p class="muted small">No decks yet</p>'}
      <div class="asg-add"><button class="primary asg-plus" data-asg="newDeck" data-id="${t.TopicID}"
        aria-label="New deck in ${esc(t.Name)}" title="New deck in ${esc(t.Name)}">+</button></div>
    </div>`;
  }).join('');
  return `<div class="rowb" style="margin-bottom:18px"><h1 style="margin:0">Assignments</h1>
      <button class="primary" data-asg="newTopic">Create new topic</button></div>
    ${topics.length ? `<div class="admboard">${cols}</div>` : '<p class="muted">No topics yet. Create your first topic.</p>'}`;
}

/* Deck page: gallery or list of cards. An empty deck shows only the Create a card button. */
function asgDeckView() {
  const d = ASG.lib.decks.find(x => x.DeckID === ASG.deckId);
  if (!d) { ASG.deckId = null; return asgBoard(); }
  const cards = ASG.lib.cards.filter(c => c.DeckID === d.DeckID)
    .sort((a, b) => String(a.Front).localeCompare(String(b.Front)));
  const back = `<div class="rowb" style="margin-bottom:18px"><button class="ghost" data-asg="backBoard">← Assignments</button></div>`;
  const header = `<div class="rowb" style="margin-bottom:14px">
      <div class="rowb" style="gap:10px;justify-content:flex-start"><h1 style="margin:0">${esc(d.Name)}</h1>
        <button class="icon" data-asg="renameDeck" data-id="${d.DeckID}" title="Rename deck" aria-label="Rename deck">${svg('edit')}</button></div>
      ${cards.length ? asgToggle('cardMode', [['gallery', 'Gallery'], ['list', 'List']], ASG.cardMode) : ''}</div>`;
  if (!cards.length) {
    return back + header + `<div class="asg-empty"><button class="primary lg" data-asg="newCard">Create a card</button></div>`;
  }
  const edit = c => `<button class="icon" data-asg="editCard" data-id="${c.CardID}" title="Edit card" aria-label="Edit card">${svg('edit')}</button>`;
  const body = ASG.cardMode === 'list'
    ? `<div class="list">${cards.map(c => `<div class="row-item">
        <span style="min-width:0"><strong>${esc(c.Front)}</strong>
        <span class="muted small block">${c.WordCount} word${c.WordCount === 1 ? '' : 's'}</span></span>${edit(c)}</div>`).join('')}</div>`
    : `<div class="grid">${cards.map(c => `<div class="tile">
        <span class="tile-name">${esc(c.Front)}</span>
        <span class="muted small">${c.WordCount} word${c.WordCount === 1 ? '' : 's'}</span>
        <div class="icons" style="margin-top:auto">${edit(c)}</div></div>`).join('')}</div>`;
  return back + header
    + (cards.length < ASG_MAX ? '<div style="margin-bottom:16px"><button class="primary" data-asg="newCard">Create a card</button></div>' : '')
    + body;
}

/* Card wizard: Step 1 enters the question, Step 2 creates the answer and saves */
/* One answer box per line. Same rule as parseWordsClient in the main script. */
function parseBlocks(text) {
  return String(text || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
}
/* Learner-style preview of the answer boxes */
function asgBlocks(text) {
  const boxes = parseBlocks(text);
  if (!boxes.length) return '<span class="muted small">Answer boxes appear here</span>';
  return `<div class="words" style="justify-content:flex-start;margin:0">${boxes.map(w => `<span class="word">${esc(w)}</span>`).join('')}</div>
    <p class="muted small" style="margin:8px 0 0">${boxes.length} box${boxes.length === 1 ? '' : 'es'} (each box is scored separately)</p>`;
}
function asgWizard() {
  const w = ASG.wiz, d = ASG.lib.decks.find(x => x.DeckID === ASG.deckId);
  const step2 = w.step === 2;
  const input = step2
    ? `<label>Answer: one box per line<textarea id="asgIn" rows="7" placeholder="Each line is one box. A box can be a word or a phrase.">${esc(w.back)}</textarea></label>
       <div class="preview" style="margin-top:16px">
         <p class="eyebrow">Learner preview</p>
         <div class="pv-front">${esc(w.front)}</div>
         <div id="asgPreview">${asgBlocks(w.back)}</div>
       </div>`
    : `<label>Question<input id="asgIn" value="${esc(w.front)}" placeholder="What the learner sees first"></label>`;
  const actions = step2
    ? `<button class="ghost" data-asg="wizBack">Back</button><button class="primary" data-asg="wizSave">Save & Continue</button>`
    : `${w.id ? `<button class="ghost danger" data-asg="deleteCard" data-id="${esc(w.id)}">Delete card</button>` : ''}<button class="ghost" data-asg="wizCancel">Cancel</button><button class="primary" data-asg="wizNext">Continue</button>`;
  return `<div class="rowb" style="margin-bottom:18px"><button class="ghost" data-asg="wizCancel">← ${esc(d ? d.Name : 'Deck')}</button></div>
    <div class="panel asg-wiz">
      <p class="eyebrow">Step ${w.step} of 2 · ${step2 ? 'Create answer' : 'Enter question'}</p>
      ${input}
      <div class="rowb end" style="margin-top:18px">${actions}</div>
    </div>`;
}

/* Copies whatever is typed in the wizard before the step changes */
function asgCapture() {
  const el = document.getElementById('asgIn');
  if (el && ASG.wiz) ASG.wiz[ASG.wiz.step === 2 ? 'back' : 'front'] = el.value;
}

async function asgSaveCard() {
  const w = ASG.wiz;
  if (!w.back.trim()) return toast('Add at least one answer box.');
  const ok = await asgWrite('libSaveCard', {id: w.id, deckId: ASG.deckId, front: w.front, back: w.back}, 'Card saved');
  if (ok) { ASG.wiz = null; renderView(); }
}

async function asgClick(t) {
  const a = t.dataset.asg, id = t.dataset.id;
  switch (a) {
    case 'newTopic':
      return admShowDialog(asgDialog('New topic',
        `<form data-asg-form="topic"><label>Topic name<input name="name" required autofocus></label>${asgDlgBtns('Create topic')}</form>`));
    case 'newDeck': {
      const top = ASG.lib.topics.find(x => x.TopicID === id);
      return admShowDialog(asgDialog(`New deck in ${esc(top ? top.Name : 'topic')}`,
        `<form data-asg-form="deck"><input type="hidden" name="topicId" value="${esc(id)}">
          <label>Deck name<input name="name" required autofocus></label>${asgDlgBtns('Create deck')}</form>`));
    }
    case 'openDeck': ASG.deckId = id; ASG.cardMode = 'gallery'; ASG.wiz = null; return renderView();
    case 'backBoard': ASG.deckId = null; ASG.wiz = null; return renderView();
    case 'cardMode': ASG.cardMode = id; return renderView();
    case 'newCard': ASG.wiz = {step: 1, id: '', front: '', back: ''}; return renderView();
    case 'editCard': {
      const c = ASG.lib.cards.find(x => x.CardID === id);
      if (c) ASG.wiz = {step: 1, id: c.CardID, front: c.Front, back: c.Back};
      return renderView();
    }
    case 'renameDeck': {
      const d = ASG.lib.decks.find(x => x.DeckID === id);
      return admShowDialog(asgDialog('Rename deck',
        `<form data-asg-form="renameDeck"><input type="hidden" name="id" value="${esc(id)}">
          <label>Deck name<input name="name" required autofocus value="${esc(d ? d.Name : '')}"></label>${asgDlgBtns('Save name')}</form>`));
    }
    case 'deleteCard': {
      if (!confirm('Delete this card from the library? Learners who already have a copy keep their progress.')) return;
      const ok = await asgWrite('libDeleteCard', {id}, 'Card deleted');
      if (ok) { ASG.wiz = null; renderView(); }
      return;
    }
    case 'wizCancel': ASG.wiz = null; return renderView();
    case 'wizNext':
      asgCapture();
      if (!ASG.wiz.front.trim()) return toast('Enter a question.');
      ASG.wiz.front = ASG.wiz.front.trim(); ASG.wiz.step = 2;
      return renderView();
    case 'wizBack': asgCapture(); ASG.wiz.step = 1; return renderView();
    case 'wizSave': asgCapture(); return asgSaveCard();
  }
}

/* Own listeners, so the existing admin handlers are untouched */
document.addEventListener('click', e => {
  const t = e.target.closest && e.target.closest('[data-asg]');
  if (t) asgClick(t);
});
document.addEventListener('submit', async e => {
  const f = e.target;
  if (!f.dataset || !f.dataset.asgForm) return;
  e.preventDefault();
  const v = Object.fromEntries(new FormData(f));
  if (f.dataset.asgForm === 'topic') {
    if (await asgWrite('libSaveTopic', {name: v.name}, 'Topic created')) closeModal();
  } else if (f.dataset.asgForm === 'renameDeck') {
    if (await asgWrite('libRenameDeck', {id: v.id, name: v.name}, 'Deck renamed')) closeModal();
  } else if (f.dataset.asgForm === 'deck') {
    if (await asgWrite('libSaveDeck', {name: v.name, topicId: v.topicId}, 'Deck created')) closeModal();
  }
});
/* Assigned Decks panel for a learner profile, grouped by topic */
/* Assigned Decks panel for a learner profile, grouped by topic */
async function asgLoadLearnerDecks(userId) {
  const host = document.getElementById('asgLD');
  if (!host) return;
  host.innerHTML = '<p class="muted">Loading…</p>';
  let list;
  try { list = await api('adminLearnerDecks', {userId}); }
  catch (err) { host.innerHTML = `<p class="muted">${esc(err.message)}</p>`; return; }
  if (!list.length) {
    host.innerHTML = '<p class="muted">No assigned decks yet.</p>';
    return;
  }
  const labels = {stage1: 'Level 1', stage2: 'Level 2', mastered: 'Mastered', empty: 'Empty'};
  const byTopic = {};
  list.forEach(d => (byTopic[d.topic] = byTopic[d.topic] || []).push(d));
  host.innerHTML = Object.keys(byTopic).sort().map(t => `
    <div class="panel" style="margin-bottom:16px">
      <div class="rowb" style="margin-bottom:10px"><strong class="asg-col-title">${esc(t)}</strong>
        <span class="muted small">${byTopic[t].length}</span></div>
      <div class="list">${byTopic[t].map(d => `<div class="row-item">
        <span style="min-width:0"><strong>${esc(d.name)}</strong>
        <span class="muted small block">${d.count} card${d.count === 1 ? '' : 's'} · ${labels[d.stage] || d.stage}${d.open ? ' · Open' : ''}</span></span>
      </div>`).join('')}</div>
    </div>`).join('');
}

document.addEventListener('input', e => {
  if (e.target.id !== 'asgIn' || !ASG.wiz || ASG.wiz.step !== 2) return;
  ASG.wiz.back = e.target.value;
  const p = document.getElementById('asgPreview');
  if (p) p.innerHTML = asgBlocks(ASG.wiz.back);
});
/***** Vocab Expansion Training - Code.gs *****/
const TZ = Session.getScriptTimeZone();
const DAY = 864e5;
const LOST_DECK = 'Lost Cards';
const MAX_DECKS = 3;   /* decks a learner can own (Lost Cards excluded) until all are Mastered */
const MAX_CARDS = 10;         /* cards per deck (Lost Cards excluded) */
const L3_PER_SESSION = 3;     /* Level 3 cards added on top of a non-Level 3 deck */
const DECK_LIMIT_MSG = 'Focus on mastering all your existing decks before creating new ones.';
const CARD_LIMIT_MSG = 'A deck can hold up to 10 cards.';
const SCHEMA = {
  Users: ['UserID','Username','DisplayName','PasswordHash','Salt','Role','Active','CreatedAt','LastLogin','FailedLogins','LockedUntil'],
  Topics: ['TopicID','UserID','ParentID','Name','Type','CreatedAt'],
  Decks: ['DeckID','UserID','TopicID','Name','CardLimit','Open','OpenedAt','CreatedAt','SourceDeckID'],
  Cards: ['CardID','DeckID','UserID','Front','Back','Note','Level','Streak','GoalSeconds','BestSeconds','Attempts','LastShownAt','Level3QueuePos','WordCount','CreatedAt','SourceCardID'],
  Sessions: ['SessionID','UserID','DeckID','StartedAt','EndedAt','Status','DayNumber','LocalDate'],
  Attempts: ['AttemptID','SessionID','CardID','UserID','Mode','StartedAt','TimeSeconds','GoalSeconds','Success','WordsRetrieved','WordsTotal','LevelBefore','LevelAfter','ClientID','TimedOut','RetrievedJson','WordsJson'],
  Words: ['WordID','CardID','Position','Text'],
  AttemptWords: ['AttemptID','WordID','Retrieved'],
  Sessions_Auth: ['Token','UserID','IssuedAt','ExpiresAt','RevokedAt'],
  ActivityLog: ['Timestamp','UserID','Action','Details']
};
/* Columns written as plain text so Sheets never turns them into dates or numbers */
const TEXT_COLS = new Set(['Front','Back','Note','Name','DisplayName','Username','Text','Details','Action','Mode',
  'LocalDate','RetrievedJson','WordsJson','Status','Type','ParentID','Token','Salt','PasswordHash','ClientID']);
let _ss = null;

/* ---------- Setup: run once from the editor, and again after any schema change ---------- */
function setupSheets() {
  Object.keys(SCHEMA).forEach(ensureSheet);
  Logger.log('Sheets ready');
}

/* Creates the sheet if missing and appends any schema columns its header lacks */
function ensureSheet(name) {
  const book = ss();
  const sh = book.getSheetByName(name) || book.insertSheet(name);
  const cols = SCHEMA[name];
  const h = sh.getLastColumn() ? sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String) : [];
  if (!h.some(Boolean)) {
    sh.getRange(1, 1, 1, cols.length).setValues([cols]);
  } else {
    const missing = cols.filter(k => !h.includes(k));
    if (missing.length) sh.getRange(1, h.length + 1, 1, missing.length).setValues([missing]);
  }
  sh.setFrozenRows(1);
}

/* ---------- HTTP ---------- */
function doGet() { return out({ok: true, data: {status: 'Vocab Expansion API running'}}); }

function doPost(e) {
  let body;
  try { body = JSON.parse(e.postData.contents); }
  catch (err) { return out({ok: false, error: 'Bad request.'}); }
  const writes = body.action !== 'getData';
  const lock = LockService.getScriptLock();
  try {
    if (writes) lock.waitLock(20000);
    return out({ok: true, data: handle(body)});
  } catch (err) {
    return out({ok: false, error: err.message});
  } finally {
    if (writes) { try { lock.releaseLock(); } catch (_) {} }
  }
}

function out(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

function handle(b) {
  const a = b.action;
  if (a === 'login') return login(b);
  if (a === 'logout') return logout(b);
  if (a === 'getData') {
    const u = authUser(b.token);
    if (b.userId) {
      if (u.Role !== 'admin') throw new Error('Not allowed.');
      return userData(b.userId, cleanDate(b.localDate));
    }
    return userData(u.UserID, cleanDate(b.localDate));
  }
  if (ADMIN[a]) {
    const u = authUser(b.token);
    if (u.Role !== 'admin') throw new Error('Admins only.');
    return ADMIN[a](b);
  }
  if (LEARNER[a]) return LEARNER[a](learnerOf(b), b);
  throw new Error('Unknown action.');
}

/* ---------- Sheet helpers (header-aware) ---------- */
function ss() {
  if (!_ss) { const id = prop('SHEET_ID'); _ss = id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet(); }
  return _ss;
}
function sheet(name) {
  const sh = ss().getSheetByName(name);
  if (!sh) throw new Error('Sheet "' + name + '" is missing. Run setupSheets() in the Apps Script editor.');
  return sh;
}
function header(name) {
  const sh = sheet(name);
  return sh.getLastColumn() ? sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String) : [];
}
function prop(k) { return PropertiesService.getScriptProperties().getProperty(k) || ''; }

function rows(name) {
  const v = sheet(name).getDataRange().getValues();
  const h = v.shift().map(String);
  return v.map((r, i) => {
    const o = {_row: i + 2};
    h.forEach((k, j) => {
      if (!k) return;
      let x = r[j];
      if (x instanceof Date) x = k === 'LocalDate' ? Utilities.formatDate(x, TZ, 'yyyy-MM-dd') : x.getTime();
      o[k] = x;
    });
    return o;
  });
}
const pub = o => { const r = {...o}; delete r._row; return r; };
const isTrue = v => v === true || String(v).toUpperCase() === 'TRUE';
const now = () => Date.now();
const uid = () => Utilities.getUuid();

/* Writes objects into rows starting at startRow, matching columns by the sheet's own header */
function writeRows(name, startRow, objs) {
  if (!objs.length) return;
  const h = header(name);
  const range = sheet(name).getRange(startRow, 1, objs.length, h.length);
  range.setNumberFormats(objs.map(() => h.map(k => TEXT_COLS.has(k) ? '@' : 'General')));
  range.setValues(objs.map(o => h.map(k => (o[k] === undefined || o[k] === null) ? '' : o[k])));
}
function appendRows(name, objs) {
  if (!objs.length) return;
  writeRows(name, sheet(name).getLastRow() + 1, objs);
}
function appendRow(name, o) { appendRows(name, [o]); }
function updateRow(name, o) { writeRows(name, o._row, [o]); }
function deleteRows(name, objs) {
  const sh = sheet(name);
  objs.map(o => o._row).sort((a, b) => b - a).forEach(r => sh.deleteRow(r));
}
function logAct(userId, action, details) {
  appendRow('ActivityLog', {Timestamp: now(), UserID: userId, Action: action, Details: details || ''});
}
function clampInt(v, a, b, d) { const n = parseInt(v, 10); return isNaN(n) ? d : Math.min(b, Math.max(a, n)); }
function shuffle(a) {
  a = [...a];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
function parseWords(text) { return String(text || '').split(/\r?\n/).map(x => x.trim()).filter(Boolean); }
function cleanDate(v) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
}
function parseJson(s) {
  try { const v = JSON.parse(s); return Array.isArray(v) ? v : null; }
  catch (_) { return null; }
}
const modeOf = level => level === 1 ? 'L1' : level === 2 ? 'L2' : 'L3';

/* ---------- Passwords and auth ---------- */
const PW_RE = /^\d{5}$/;
function checkPw(pw) {
  pw = String(pw ?? '');
  if (!PW_RE.test(pw)) throw new Error('Password must be exactly 5 digits (00000 to 99999).');
  return pw;
}
function hashPw(salt, pw) {
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, salt + ':' + pw, Utilities.Charset.UTF_8);
  return 'h:' + bytes.map(b => ((b + 256) % 256).toString(16).padStart(2, '0')).join('');
}
function issue(userId) {
  const token = 't_' + uid() + uid().replace(/-/g, '');
  appendRow('Sessions_Auth', {Token: token, UserID: userId, IssuedAt: now(), ExpiresAt: now() + 30 * DAY, RevokedAt: ''});
  return token;
}
function authUser(token) {
  const s = rows('Sessions_Auth').find(x => x.Token === token && !x.RevokedAt && Number(x.ExpiresAt) > now());
  if (!s) throw new Error('Your session has expired. Please sign in again.');
  if (s.UserID === 'ADMIN') return {UserID: 'ADMIN', Role: 'admin', Username: prop('ADMIN_USERNAME')};
  const u = rows('Users').find(x => x.UserID === s.UserID);
  if (!u || !isTrue(u.Active)) throw new Error('This account is unavailable.');
  return u;
}
function learnerOf(b) {
  const u = authUser(b.token);
  if (u.Role !== 'learner') throw new Error('Admins can view learner data but cannot change it.');
  return u;
}
function login(b) {
  if (b.role === 'admin') {
    const user = prop('ADMIN_USERNAME'), pass = prop('ADMIN_PASSWORD');
    if (!user || !pass || String(b.username || '').trim() !== user || String(b.password || '') !== pass) {
      throw new Error('Wrong admin username or password.');
    }
    logAct('ADMIN', 'admin login');
    return {token: issue('ADMIN'), role: 'admin', username: user};
  }
  const name = String(b.username || '').trim().toLowerCase();
  const pw = checkPw(b.password);
  const u = rows('Users').find(x => String(x.Username).trim().toLowerCase() === name && x.Role === 'learner');
  if (!u) throw new Error('Wrong username or password.');
  if (!isTrue(u.Active)) throw new Error('This account has been deactivated.');
  if (Number(u.LockedUntil) > now()) {
    throw new Error('Account locked after too many failed logins. Try again in ' + Math.ceil((Number(u.LockedUntil) - now()) / 60000) + ' minutes.');
  }
  if (hashPw(u.Salt, pw) !== u.PasswordHash) {
    const fails = (Number(u.FailedLogins) || 0) + 1;
    u.FailedLogins = fails >= 5 ? 0 : fails;
    u.LockedUntil = fails >= 5 ? now() + 15 * 60000 : 0;
    updateRow('Users', u);
    throw new Error(fails >= 5 ? 'Too many failed logins. Account locked for 15 minutes.' : `Wrong username or password. ${5 - fails} attempts left.`);
  }
  u.FailedLogins = 0; u.LockedUntil = 0; u.LastLogin = now();
  updateRow('Users', u);
  logAct(u.UserID, 'login');
  return {token: issue(u.UserID), role: 'learner', username: u.Username, displayName: u.DisplayName};
}
function logout(b) {
  const t = rows('Sessions_Auth').find(x => x.Token === b.token);
  if (t && !t.RevokedAt) { t.RevokedAt = now(); updateRow('Sessions_Auth', t); }
  return {};
}
function revokeAll(userId) {
  rows('Sessions_Auth').filter(t => t.UserID === userId && !t.RevokedAt).forEach(t => { t.RevokedAt = now(); updateRow('Sessions_Auth', t); });
}

/* ---------- Deck stages and open-deck rules ---------- */
/* Mastered = every card at Level 3. A deck with no cards is 'empty', never Mastered. */
function stageOf(cs) {
  if (!cs.length) return 'empty';
  if (cs.every(c => +c.Level === 3)) return 'mastered';
  if (cs.every(c => +c.Level >= 2)) return 'stage2';
  return 'stage1';
}
/* Up to MAX_OPEN non-Mastered decks can be open at once. Mastered decks are not open,
   but stay practisable for Level 3. Lost Cards is never opened. */
function evaluate(decks, cards) {
  const by = {};
  cards.forEach(c => (by[c.DeckID] = by[c.DeckID] || []).push(c));
  const info = {};
  decks.forEach(d => {
    const cs = by[d.DeckID] || [], stage = stageOf(cs);
    info[d.DeckID] = {stage, count: cs.length, open: d.Name !== LOST_DECK && isTrue(d.Open) && stage !== 'mastered',
      practisable: false, reason: null, canOpen: false};
  });
  decks.forEach(d => {
    const i = info[d.DeckID];
    if (d.Name === LOST_DECK) i.reason = 'Cards from deleted decks. Move them to a deck to practise.';
    else if (!i.count) i.reason = 'Add at least one card first.';
    else if (i.stage === 'mastered') i.reason = 'Level 3 deck. Still available to practise.';
    i.canOpen = !i.open && !i.reason;
    i.practisable = i.open || (i.stage === 'mastered' && d.Name !== LOST_DECK);
  });
  return info;
}

/* A learner may create a new deck only while they have fewer than MAX_DECKS (Lost Cards excluded),
   or when every one of their decks is Mastered. */
function canCreateDeck(u) {
  const ds = rows('Decks').filter(d => d.UserID === u.UserID && d.Name !== LOST_DECK);
  if (ds.length < MAX_DECKS) return true;
  const cards = rows('Cards').filter(c => c.UserID === u.UserID);
  const info = evaluate(ds, cards);
  return ds.every(d => info[d.DeckID].stage === 'mastered');
}

/* ---------- Learner data helpers ---------- */
function ownedCard(u, id) {
  const c = rows('Cards').find(x => x.CardID === id && x.UserID === u.UserID);
  if (!c) throw new Error('Card not found.');
  return c;
}
function cardCount(deckId) {
  return rows('Cards').filter(c => c.DeckID === deckId).length;
}

function usedToday(userId, deckId, localDate) {
  return rows('Sessions').some(s => s.UserID === userId && s.DeckID === deckId && s.LocalDate === localDate);
}
function dayNumber(deckId, localDate) {
  const days = new Set(rows('Sessions').filter(s => s.DeckID === deckId).map(s => s.LocalDate).filter(Boolean));
  days.add(localDate);
  return [...days].sort().indexOf(localDate) + 1;
}

/* Returns the user's "Lost Cards" deck, creating it the first time it is needed */
function lostDeckFor(u) {
  const existing = rows('Decks').find(d => d.UserID === u.UserID && d.Name === LOST_DECK);
  if (existing) return existing;
  const deck = {DeckID: uid(), UserID: u.UserID, TopicID: '', Name: LOST_DECK, CardLimit: MAX_CARDS, Open: false, OpenedAt: '', CreatedAt: now()};
  appendRow('Decks', deck);
  return deck;
}

/* ---------- Learner actions ---------- */
function saveTopic(u, b) {
  const name = String(b.name || '').trim();
  if (!name) throw new Error('Topic name is required.');
  appendRow('Topics', {TopicID: uid(), UserID: u.UserID, ParentID: '', Name: name, Type: 'topic', CreatedAt: now()});
  return {};
}

function saveDeck(u, b) {
  const name = String(b.name || '').trim();
  if (!name) throw new Error('Deck name is required.');
  if (!canCreateDeck(u)) throw new Error(DECK_LIMIT_MSG);
  let topicId = '';
  if (b.topicId) {
    const t = rows('Topics').find(x => x.TopicID === b.topicId && x.UserID === u.UserID);
    if (!t) throw new Error('Folder not found.');
    topicId = t.TopicID;
  }
  appendRow('Decks', {DeckID: uid(), UserID: u.UserID, TopicID: topicId, Name: name, CardLimit: MAX_CARDS, Open: false, OpenedAt: '', CreatedAt: now()});
  return {};
}

function saveCard(u, b) {
  const front = String(b.front || '').trim(), back = String(b.back || '').trim(), note = String(b.note || '').trim();
  if (!front || !back) throw new Error('Question and answer are required.');
  const words = parseWords(back);
  if (!words.length) throw new Error('Add at least one word in the answer.');
  if (b.id) {
    const card = ownedCard(u, b.id);
    Object.assign(card, {Front: front, Back: back, Note: note, WordCount: words.length});
    updateRow('Cards', card);
    deleteRows('Words', rows('Words').filter(w => w.CardID === card.CardID));
    appendRows('Words', words.map((t, i) => ({WordID: uid(), CardID: card.CardID, Position: i + 1, Text: t})));
    return {};
  }
  const deck = rows('Decks').find(d => d.DeckID === b.deckId && d.UserID === u.UserID);
  if (!deck) throw new Error('Deck not found.');
  if (deck.Name !== LOST_DECK && cardCount(deck.DeckID) >= MAX_CARDS) throw new Error(CARD_LIMIT_MSG);
  const card = {CardID: uid(), DeckID: deck.DeckID, UserID: u.UserID, Front: front, Back: back, Note: note, Level: 1, Streak: 0,
    GoalSeconds: 0, BestSeconds: '', Attempts: 0, LastShownAt: '', Level3QueuePos: 0, WordCount: words.length, CreatedAt: now()};
  appendRow('Cards', card);
  appendRows('Words', words.map((t, i) => ({WordID: uid(), CardID: card.CardID, Position: i + 1, Text: t})));
  return {};
}

function deleteCard(u, b) {
  const c = ownedCard(u, b.cardId);
  deleteRows('Words', rows('Words').filter(w => w.CardID === c.CardID));
  deleteRows('Cards', [c]);
  return {};
}

/* Moves the deck's cards to Lost Cards, removes the deck, and keeps attempts and sessions for history */
function deleteDeck(u, b) {
  const deck = rows('Decks').find(d => d.DeckID === b.deckId && d.UserID === u.UserID);
  if (!deck) throw new Error('Deck not found.');
  if (deck.Name === LOST_DECK) throw new Error('The Lost Cards deck cannot be deleted.');
  const lost = lostDeckFor(u);
  const cards = rows('Cards').filter(c => c.DeckID === deck.DeckID && c.UserID === u.UserID);
  cards.forEach(c => { c.DeckID = lost.DeckID; updateRow('Cards', c); });
  deleteRows('Decks', [deck]);
  logAct(u.UserID, 'deck deleted', deck.Name + ' → ' + cards.length + ' card(s) moved to ' + LOST_DECK);
  return {};
}

/* Reassigns one card to another deck the user owns */
function moveCard(u, b) {
  const c = ownedCard(u, b.cardId);
  const decks = rows('Decks').filter(d => d.UserID === u.UserID);
  const target = decks.find(d => d.DeckID === b.deckId);
  if (!target) throw new Error('Deck not found.');
  if (c.DeckID === target.DeckID) return {};
  if (target.Name !== LOST_DECK && cardCount(target.DeckID) >= MAX_CARDS) throw new Error(CARD_LIMIT_MSG);
  const from = decks.find(d => d.DeckID === c.DeckID);
  c.DeckID = target.DeckID;
  updateRow('Cards', c);
  logAct(u.UserID, 'card moved', c.Front + ': ' + (from ? from.Name : 'deleted deck') + ' → ' + target.Name);
  return {};
}

function setGoal(u, b) {
  const c = ownedCard(u, b.cardId);
  c.GoalSeconds = clampInt(b.seconds, 1, 600, 15);
  updateRow('Cards', c);
  logAct(u.UserID, 'goal changed', c.Front + ' → ' + c.GoalSeconds + 's');
  return {card: pub(c)};
}

function openDeck(u, b) {
  const decks = rows('Decks').filter(d => d.UserID === u.UserID);
  const cards = rows('Cards').filter(c => c.UserID === u.UserID);
  const deck = decks.find(d => d.DeckID === b.deckId);
  if (!deck) throw new Error('Deck not found.');
  const info = evaluate(decks, cards)[deck.DeckID];
  if (info.open) return {};
  if (!info.canOpen) throw new Error(info.reason);
  /* Housekeeping: a Mastered deck should not keep an Open flag */
  decks.forEach(d => {
    if (isTrue(d.Open) && stageOf(cards.filter(c => c.DeckID === d.DeckID)) === 'mastered') {
      d.Open = false; updateRow('Decks', d);
    }
  });
  deck.Open = true; deck.OpenedAt = now();
  updateRow('Decks', deck);
  logAct(u.UserID, 'deck opened', deck.Name);
  return {};
}

/* Picks up to n Level 3 cards from the rotation queue (Level3QueuePos: 1 = served this rotation). */
function pickLevel3(pool, n, dirty) {
  const chosen = [];
  const mark = (c, v) => { if (+c.Level3QueuePos !== v) { c.Level3QueuePos = v; dirty.add(c); } };
  while (chosen.length < n && pool.length) {
    let avail = pool.filter(c => +c.Level3QueuePos === 0 && !chosen.includes(c));
    if (!avail.length) {
      pool.forEach(c => mark(c, chosen.includes(c) ? 1 : 0));
      avail = pool.filter(c => !chosen.includes(c));
      if (!avail.length) break;
    }
    const c = shuffle(avail)[0];
    mark(c, 1); chosen.push(c);
  }
  return chosen;
}

function startSession(u, b) {
  const localDate = cleanDate(b.localDate);
  const decks = rows('Decks').filter(d => d.UserID === u.UserID);
  const cards = rows('Cards').filter(c => c.UserID === u.UserID);
  const deck = decks.find(d => d.DeckID === b.deckId);
  if (!deck) throw new Error('Deck not found.');
  const info = evaluate(decks, cards)[deck.DeckID];
  if (!info.practisable) throw new Error(info.reason || 'Open this deck before starting a session.');
  if (!info.count) throw new Error('This deck has no cards yet.');
  /* One session per deck per local calendar day (resets at 00:00 on the learner's device date) */
  if (usedToday(u.UserID, deck.DeckID, localDate)) {
    throw new Error('You already practised this deck today. The next attempt opens tomorrow.');
  }
  const deckCards = cards.filter(c => c.DeckID === deck.DeckID);
  const mastered = info.stage === 'mastered';
  const dirty = new Set();
  /* Every card in the deck is practised. A Level 3 deck has no extras.
     Any other deck gets up to 3 Level 3 cards added on top. */
  const base = shuffle(deckCards);
  const extra = mastered ? [] : pickLevel3(deckCards.filter(c => +c.Level === 3), L3_PER_SESSION, dirty);
  dirty.forEach(c => updateRow('Cards', c));
  const plan = base.map(c => ({c, mode: 'L' + c.Level}));
  extra.forEach(c => {
    const pos = Math.floor(Math.random() * (plan.length + 1));
    plan.splice(pos, 0, {c, mode: 'L3'});
  });
  const sid = uid(), day = dayNumber(deck.DeckID, localDate);
  appendRow('Sessions', {SessionID: sid, UserID: u.UserID, DeckID: deck.DeckID, StartedAt: now(), EndedAt: '',
    Status: 'Active', DayNumber: day, LocalDate: localDate});
  logAct(u.UserID, 'session started', deck.Name);
  const words = rows('Words');
  const wordsOf = id => words.filter(w => w.CardID === id).sort((x, y) => x.Position - y.Position).map(w => ({id: w.WordID, text: w.Text}));
  return {
    sessionId: sid, dayNumber: day,
    items: plan.map(({c, mode}) => {
      const goal = Number(c.GoalSeconds) || 0;
      return {cardId: c.CardID, mode, level: +c.Level, front: c.Front, note: c.Note, words: wordsOf(c.CardID),
        goal, limit: mode === 'L1' ? 90 : goal, needsGoal: mode !== 'L1' && goal <= 0};
    })
  };
}

function saveAttempt(u, b) {
  const clientId = String(b.clientId || '');
  if (clientId && rows('Attempts').some(a => a.ClientID === clientId && a.UserID === u.UserID)) return {duplicate: true};
  const s = rows('Sessions').find(x => x.SessionID === b.sessionId && x.UserID === u.UserID);
  if (!s) throw new Error('Session not found.');
  const card = ownedCard(u, b.cardId);
  const words = rows('Words').filter(w => w.CardID === card.CardID).sort((x, y) => x.Position - y.Position);
  if (!words.length) throw new Error('This card has no words.');
  const flags = Array.isArray(b.retrieved) ? b.retrieved.map(v => v === true) : [];
  if (flags.length !== words.length) throw new Error('Mark every word as Retrieved or Missed before saving.');
  const level = +card.Level;
  const goal = Number(card.GoalSeconds) || 0;
  if (level >= 2 && goal <= 0) throw new Error('Set a time goal for this card first.');
  const limit = level === 1 ? 90 : goal;
  const time = Math.max(0, Number(b.timeSeconds) || 0);
  const timedOut = b.timedOut === true;
  const got = flags.filter(Boolean).length, total = words.length;
  const allRight = got === total;
  const success = allRight && !timedOut && time <= limit;

  let newLevel = level, streak = Number(card.Streak) || 0, promoted = false, dropped = false;
  if (level === 1 || level === 2) {
    streak = success ? streak + 1 : 0;
    if (streak >= 2) { newLevel = level + 1; streak = 0; promoted = true; }
  } else {
    if (success) {
      streak = 0;
    } else {
      streak += 1;
      if (streak >= 2) { newLevel = 2; streak = 0; dropped = true; }
    }
  }

  const attemptId = uid();
  appendRow('Attempts', {AttemptID: attemptId, SessionID: s.SessionID, CardID: card.CardID, UserID: u.UserID,
    Mode: modeOf(level), StartedAt: Number(b.startedAt) || now(), TimeSeconds: time, GoalSeconds: goal,
    Success: success, WordsRetrieved: got, WordsTotal: total, LevelBefore: level, LevelAfter: newLevel, ClientID: clientId,
    TimedOut: timedOut, RetrievedJson: JSON.stringify(flags), WordsJson: JSON.stringify(words.map(w => w.Text))});
  appendRows('AttemptWords', words.map((w, i) => ({AttemptID: attemptId, WordID: w.WordID, Retrieved: flags[i]})));

  card.Level = newLevel;
  card.Streak = streak;
  card.Attempts = (Number(card.Attempts) || 0) + 1;
  card.LastShownAt = now();
  if (allRight && !timedOut && (card.BestSeconds === '' || card.BestSeconds == null || time < Number(card.BestSeconds))) card.BestSeconds = time;
  if (newLevel === 3 && level !== 3) card.Level3QueuePos = 0;
  updateRow('Cards', card);
  if (newLevel !== level) logAct(u.UserID, 'level change', card.Front + ': L' + level + ' → L' + newLevel);

  return {
    attempt: {retrieved: got, total, time, success, limit, timedOut, levelBefore: level, levelAfter: newLevel, streak, promoted, dropped},
    card: pub(card)
  };
}

function finishSession(u, b) {
  const s = rows('Sessions').find(x => x.SessionID === b.sessionId && x.UserID === u.UserID);
  if (!s) throw new Error('Session not found.');
  if (s.Status === 'Active') {
    s.Status = b.Incomplete ? 'Incomplete' : 'Completed';
    s.EndedAt = now();
    updateRow('Sessions', s);
    logAct(u.UserID, 'session ' + (b.Incomplete ? 'stopped' : 'completed'), s.SessionID);
  }
  return {};
}

const LEARNER = {saveTopic, saveDeck, saveCard, deleteCard, deleteDeck, moveCard, setGoal, openDeck, startSession, saveAttempt, finishSession};

/* ---------- Read model for the app ---------- */
function userData(userId, localDate) {
  const decks0 = rows('Decks').filter(d => d.UserID === userId);
  const cards0 = rows('Cards').filter(c => c.UserID === userId);
  const sess0 = rows('Sessions').filter(s => s.UserID === userId);
  const atts = rows('Attempts').filter(a => a.UserID === userId);
  const info = evaluate(decks0, cards0);
  const sum = (arr, k) => arr.reduce((t, x) => t + (Number(x[k]) || 0), 0);
  return {
    topics: rows('Topics').filter(t => t.UserID === userId).map(pub),
    decks: decks0.map(d => ({...pub(d), ...info[d.DeckID]})),
    cards: cards0.map(pub),
    sessions: sess0.map(s => {
      const a = atts.filter(x => x.SessionID === s.SessionID);
      return {...pub(s), retrieved: sum(a, 'WordsRetrieved'), total: sum(a, 'WordsTotal')};
    }),
    attempts: atts.map(a => ({
      ...pub(a),
      retrieved: parseJson(a.RetrievedJson),
      words: parseJson(a.WordsJson),
      timedOut: isTrue(a.TimedOut)
    })),
    attemptedToday: Object.fromEntries(sess0.filter(s => s.LocalDate === localDate).map(s => [s.DeckID, true]))
  };
}

/* ---------- Admin actions ---------- */
const ADMIN = {
  adminListLearners: () => {
    const decks = rows('Decks'), cards = rows('Cards'), sessions = rows('Sessions');
    return rows('Users').filter(u => u.Role === 'learner').map(u => {
      const myDecks = decks.filter(d => d.UserID === u.UserID);
      const info = evaluate(myDecks, cards.filter(c => c.UserID === u.UserID));
      return {
        UserID: u.UserID, Username: u.Username, DisplayName: u.DisplayName, Active: isTrue(u.Active), LastLogin: u.LastLogin,
        Sessions: sessions.filter(s => s.UserID === u.UserID).length,
        OpenDecks: myDecks.filter(d => info[d.DeckID].open).map(d => ({name: d.Name, stage: info[d.DeckID].stage}))
      };
    });
  },

  adminActivity: () => {
    const names = {ADMIN: 'admin'};
    rows('Users').forEach(u => names[u.UserID] = u.Username);
    return rows('ActivityLog').slice(-300).reverse().map(a => ({
      time: Number(a.Timestamp), who: names[a.UserID] || a.UserID, action: a.Action, details: a.Details
    }));
  },

  adminCreateLearner: b => {
    const username = String(b.username || '').trim();
    const displayName = String(b.displayName || '').trim() || username;
    if (!username) throw new Error('Username is required.');
    const pw = checkPw(b.password);
    if (rows('Users').some(u => String(u.Username).trim().toLowerCase() === username.toLowerCase())) {
      throw new Error('That username is taken.');
    }
    const salt = uid();
    appendRow('Users', {UserID: uid(), Username: username, DisplayName: displayName, PasswordHash: hashPw(salt, pw), Salt: salt,
      Role: 'learner', Active: true, CreatedAt: now(), LastLogin: '', FailedLogins: 0, LockedUntil: 0});
    logAct('ADMIN', 'learner created', username);
    return {};
  },

  adminResetPassword: b => {
    const u = rows('Users').find(x => x.UserID === b.userId && x.Role === 'learner');
    if (!u) throw new Error('Learner not found.');
    const pw = checkPw(b.password);
    u.Salt = uid(); u.PasswordHash = hashPw(u.Salt, pw); u.FailedLogins = 0; u.LockedUntil = 0;
    updateRow('Users', u);
    revokeAll(u.UserID);
    logAct('ADMIN', 'password reset', u.Username);
    return {};
  },

  adminUpdateProfile: b => {
    const u = rows('Users').find(x => x.UserID === b.userId && x.Role === 'learner');
    if (!u) throw new Error('Learner not found.');
    if (b.displayName !== undefined) {
      const dn = String(b.displayName).trim();
      if (!dn) throw new Error('Display name is required.');
      u.DisplayName = dn;
    }
    if (b.username !== undefined) {
      const un = String(b.username).trim();
      if (!un) throw new Error('User name is required.');
      if (rows('Users').some(x => x.UserID !== u.UserID && String(x.Username).trim().toLowerCase() === un.toLowerCase())) {
        throw new Error('That user name is taken.');
      }
      u.Username = un;
    }
    updateRow('Users', u);
    logAct('ADMIN', 'learner profile updated', u.Username);
    return {};
  },

  adminDeleteLearner: b => {
    const u = rows('Users').find(x => x.UserID === b.userId && x.Role === 'learner');
    if (!u) throw new Error('Learner not found.');
    const id = u.UserID;
    const cardIds = new Set(rows('Cards').filter(c => c.UserID === id).map(c => c.CardID));
    const attemptIds = new Set(rows('Attempts').filter(a => a.UserID === id).map(a => a.AttemptID));
    deleteRows('AttemptWords', rows('AttemptWords').filter(w => attemptIds.has(w.AttemptID)));
    deleteRows('Attempts', rows('Attempts').filter(a => a.UserID === id));
    deleteRows('Words', rows('Words').filter(w => cardIds.has(w.CardID)));
    deleteRows('Cards', rows('Cards').filter(c => c.UserID === id));
    deleteRows('Sessions', rows('Sessions').filter(s => s.UserID === id));
    deleteRows('Decks', rows('Decks').filter(d => d.UserID === id));
    deleteRows('Topics', rows('Topics').filter(t => t.UserID === id));
    deleteRows('Sessions_Auth', rows('Sessions_Auth').filter(t => t.UserID === id));
    deleteRows('Users', [u]);
    logAct('ADMIN', 'learner deleted', u.Username);
    return {};
  },

  adminSetActive: b => {
    const u = rows('Users').find(x => x.UserID === b.userId && x.Role === 'learner');
    if (!u) throw new Error('Learner not found.');
    u.Active = b.active === true;
    updateRow('Users', u);
    if (!u.Active) revokeAll(u.UserID);
    logAct('ADMIN', u.Active ? 'learner activated' : 'learner deactivated', u.Username);
    return {};
  },

  adminExportCsv: b => {
    const users = {}; rows('Users').forEach(u => users[u.UserID] = u.Username);
    const decks = {}; rows('Decks').forEach(d => decks[d.DeckID] = d.Name);
    const cards = {}; rows('Cards').forEach(c => cards[c.CardID] = c.Front);
    const sess = {}; rows('Sessions').forEach(s => sess[s.SessionID] = s);
    const list = rows('Attempts').filter(a => !b.userId || a.UserID === b.userId);
    const head = ['Date','Learner','Deck','Card','Mode','TimeSeconds','GoalSeconds','WordsRetrieved','WordsTotal','Success','LevelBefore','LevelAfter'];
    const lines = [head, ...list.map(a => {
      const s = sess[a.SessionID] || {};
      return [new Date(Number(a.StartedAt)).toISOString(), users[a.UserID], decks[s.DeckID], cards[a.CardID], a.Mode,
        a.TimeSeconds, a.GoalSeconds, a.WordsRetrieved, a.WordsTotal, a.Success, a.LevelBefore, a.LevelAfter];
    })];
    const csv = lines.map(r => r.map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
    return {csv};
  }
};
/* ---------- Assignments: shared admin library (Phase 1) ---------- */
const LIB = 'LIBRARY'; /* owner ID for every library row, so learner queries never see it */

function replaceWords(cardId, words) {
  deleteRows('Words', rows('Words').filter(w => w.CardID === cardId));
  appendRows('Words', words.map((t, i) => ({WordID: uid(), CardID: cardId, Position: i + 1, Text: t})));
}

/* Pushes a library card's question and answer to every learner copy. Learner progress is not touched. */
function propagateCard(src, words) {
  const copies = rows('Cards').filter(c => c.SourceCardID === src.CardID);
  copies.forEach(c => {
    Object.assign(c, {Front: src.Front, Back: src.Back, WordCount: words.length});
    updateRow('Cards', c);
    replaceWords(c.CardID, words);
  });
  return copies.length;
}

function libData() {
  const decks = rows('Decks').filter(d => d.UserID === LIB);
  const cards = rows('Cards').filter(c => c.UserID === LIB);
  return {
    topics: rows('Topics').filter(t => t.UserID === LIB).map(pub),
    decks: decks.map(d => ({...pub(d), count: cards.filter(c => c.DeckID === d.DeckID).length})),
    cards: cards.map(pub)
  };
}

function libSaveTopic(b) {
  const name = String(b.name || '').trim();
  if (!name) throw new Error('Topic name is required.');
  appendRow('Topics', {TopicID: uid(), UserID: LIB, ParentID: '', Name: name, Type: 'topic', CreatedAt: now()});
  logAct('ADMIN', 'library topic created', name);
  return {};
}

function libSaveDeck(b) {
  const name = String(b.name || '').trim();
  if (!name) throw new Error('Deck name is required.');
  const t = rows('Topics').find(x => x.TopicID === b.topicId && x.UserID === LIB);
  if (!t) throw new Error('Topic not found.');
  appendRow('Decks', {DeckID: uid(), UserID: LIB, TopicID: t.TopicID, Name: name, CardLimit: MAX_CARDS,
    Open: false, OpenedAt: '', CreatedAt: now(), SourceDeckID: ''});
  logAct('ADMIN', 'library deck created', name);
  return {};
}

function libSaveCard(b) {
  const front = String(b.front || '').trim(), back = String(b.back || '').trim();
  if (!front || !back) throw new Error('Question and answer are required.');
  const words = parseWords(back);
  if (!words.length) throw new Error('Add at least one word in the answer.');

  if (b.id) {
    const card = rows('Cards').find(c => c.CardID === b.id && c.UserID === LIB);
    if (!card) throw new Error('Card not found.');
    Object.assign(card, {Front: front, Back: back, WordCount: words.length});
    updateRow('Cards', card);
    replaceWords(card.CardID, words);
    propagateCard(card, words);
    logAct('ADMIN', 'library card edited', front);
    return {};
  }

  const deck = rows('Decks').find(d => d.DeckID === b.deckId && d.UserID === LIB);
  if (!deck) throw new Error('Deck not found.');
  if (cardCount(deck.DeckID) >= MAX_CARDS) throw new Error(CARD_LIMIT_MSG);
  const card = {CardID: uid(), DeckID: deck.DeckID, UserID: LIB, Front: front, Back: back, Note: '', Level: 1, Streak: 0,
    GoalSeconds: 0, BestSeconds: '', Attempts: 0, LastShownAt: '', Level3QueuePos: 0, WordCount: words.length,
    CreatedAt: now(), SourceCardID: ''};
  appendRow('Cards', card);
  appendRows('Words', words.map((t, i) => ({WordID: uid(), CardID: card.CardID, Position: i + 1, Text: t})));
  logAct('ADMIN', 'library card created', front);
  return {};
}

Object.assign(ADMIN, {
  libData: () => libData(),
  libSaveTopic: b => libSaveTopic(b),
  libSaveDeck: b => libSaveDeck(b),
  libSaveCard: b => libSaveCard(b)
});
Object.assign(ADMIN, {
  adminLearnerDecks: b => {
    const u = rows('Users').find(x => x.UserID === b.userId && x.Role === 'learner');
    if (!u) throw new Error('Learner not found.');
    const mine = rows('Decks').filter(d => d.UserID === u.UserID);
    const cards = rows('Cards').filter(c => c.UserID === u.UserID);
    const info = evaluate(mine, cards);
    const libDecks = rows('Decks').filter(d => d.UserID === LIB);
    const libTopics = rows('Topics').filter(t => t.UserID === LIB);
    return mine.filter(d => d.SourceDeckID).map(d => {
      const src = libDecks.find(x => x.DeckID === d.SourceDeckID);
      const topic = src ? libTopics.find(t => t.TopicID === src.TopicID) : null;
      const i = info[d.DeckID];
      return {
        deckId: d.DeckID, name: d.Name, topic: topic ? topic.Name : 'No topic',
        stage: i.stage, open: i.open, count: i.count,
        cards: cards.filter(c => c.DeckID === d.DeckID).map(c => ({cardId: c.CardID, front: c.Front, level: +c.Level}))
      };
    });
  }
});
/* ---------- Assignments: rename deck and delete library card ---------- */
function libRenameDeck(b) {
  const name = String(b.name || '').trim();
  if (!name) throw new Error('Deck name is required.');
  const deck = rows('Decks').find(d => d.DeckID === b.id && d.UserID === LIB);
  if (!deck) throw new Error('Deck not found.');
  const oldName = deck.Name;
  deck.Name = name;
  updateRow('Decks', deck);
  /* Learner copies carry the deck name, so they are renamed too. Progress is not touched. */
  const copies = rows('Decks').filter(d => d.SourceDeckID === deck.DeckID);
  copies.forEach(c => { c.Name = name; updateRow('Decks', c); });
  logAct('ADMIN', 'library deck renamed', oldName + ' → ' + name);
  return {};
}

/* Option A: the library card is removed and learner copies are unlinked.
   Copies keep their own words, progress and history, but no longer receive edits. */
function libDeleteCard(b) {
  const card = rows('Cards').find(c => c.CardID === b.id && c.UserID === LIB);
  if (!card) throw new Error('Card not found.');
  const copies = rows('Cards').filter(c => c.SourceCardID === card.CardID);
  copies.forEach(c => { c.SourceCardID = ''; updateRow('Cards', c); });
  deleteRows('Words', rows('Words').filter(w => w.CardID === card.CardID));
  deleteRows('Cards', [card]);
  logAct('ADMIN', 'library card deleted', card.Front + ' (' + copies.length + ' learner cop' + (copies.length === 1 ? 'y' : 'ies') + ' unlinked)');
  return {unlinked: copies.length};
}

Object.assign(ADMIN, {
  libRenameDeck: b => libRenameDeck(b),
  libDeleteCard: b => libDeleteCard(b)
});
/***** Suggestions: Gemini drafts for the admin library (review-first) *****/
const SUG_QUEUE_MAX = 10;     /* generation stops when this many drafts are Pending */
const SUG_DAILY_MAX = 50;     /* ceiling per run */
const SUG_BATCH = 5;          /* decks per Gemini call */
const SUG_MAX_CALLS = 4;      /* Gemini calls per run */
const SUG_MIN_EXAMPLES = 10;  /* library decks with cards needed before generation runs */
const SUG_MAX_BLOCKS = 12;
const SUG_TRIGGER_HOUR = 6;
const SUG_MODEL = 'gemini-3.1-flash-lite';

SCHEMA.Suggestions = ['SuggestionID','Status','CreatedAt','ReviewedAt','TopicName','DeckName','Payload','Source','Error'];
['Payload','TopicName','DeckName','Source','Error'].forEach(k => TEXT_COLS.add(k));

const sugEnabled = () => prop('SUG_ENABLED') === 'true';
const sugModel = () => prop('GEMINI_MODEL') || SUG_MODEL;
const pendingCount = () => rows('Suggestions').filter(s => s.Status === 'Pending').length;

function sugPayload(s) {
  try { const v = JSON.parse(s.Payload); return v && typeof v === 'object' ? v : null; }
  catch (_) { return null; }
}

/* Validates a draft (from Gemini or from the editor). Throws a readable error if it is unusable. */
function sugCheck(raw) {
  raw = raw || {};
  const topic = String(raw.topic || '').trim().slice(0, 60);
  const name = String(raw.name || '').trim().slice(0, 60);
  if (!topic || !name) throw new Error('Topic and deck name are required.');
  const cards = Array.isArray(raw.cards) ? raw.cards : [];
  if (!cards.length || cards.length > MAX_CARDS) throw new Error('A deck needs 1 to ' + MAX_CARDS + ' cards.');
  const fronts = new Set();
  const out = cards.map(c => {
    const front = String((c && c.front) || '').trim();
    const src = c && c.blocks;
    const blocks = (Array.isArray(src) ? src : String(src || '').split(/\r?\n/))
      .map(x => String(x).trim()).filter(Boolean);
    if (!front) throw new Error('Every card needs a question.');
    if (fronts.has(front.toLowerCase())) throw new Error('"' + front + '" appears twice in this deck.');
    fronts.add(front.toLowerCase());
    if (!blocks.length) throw new Error('"' + front + '" needs at least one answer box.');
    if (blocks.length > SUG_MAX_BLOCKS) throw new Error('"' + front + '" has more than ' + SUG_MAX_BLOCKS + ' boxes.');
    return {front, blocks};
  });
  return {topic, name, cards: out};
}

/* Style profile: real library decks become the examples the model imitates */
function sugProfile() {
  const lib = libData();
  const topicName = id => { const t = lib.topics.find(x => x.TopicID === id); return t ? t.Name : ''; };
  return {
    topics: lib.topics.map(t => t.Name),
    decks: lib.decks.map(d => ({
      topic: topicName(d.TopicID),
      name: d.Name,
      cards: lib.cards.filter(c => c.DeckID === d.DeckID)
        .sort((a, b) => String(a.Front).localeCompare(String(b.Front)))
        .map(c => ({front: c.Front, blocks: parseWords(c.Back)}))
    }))
  };
}

function sugPrompt(ctx, n, takenDecks, takenFronts) {
  return [
    'You write vocabulary decks for an English speaking-practice app.',
    'Structure: a Topic holds Decks. A Deck is a sub-topic, for example "Income" inside "Money words". A Deck holds 1 to 10 Cards. A Card has a Front (the word or phrase the learner sees) and Blocks (answer boxes, one per line). Blocks are the members of that word family or closely related expressions the learner must recall. Each block is short: a word or a short phrase.',
    'Copy the style of the example decks: naming, number of cards, number of blocks, length of fronts and blocks, and how deep each word family goes.',
    `Propose exactly ${n} new decks. Place each deck under an existing topic when it fits; otherwise propose a new topic name.`,
    'Existing topics: ' + JSON.stringify(ctx.topics),
    'Example decks from the library: ' + JSON.stringify(ctx.sample),
    'Do not use these deck names: ' + JSON.stringify(takenDecks),
    'Do not use these card questions: ' + JSON.stringify(takenFronts),
    'Only include blocks you are confident are correct.',
    'Respond with JSON only, in this shape: {"decks":[{"topic":"...","name":"...","cards":[{"front":"...","blocks":["...","..."]}]}]}'
  ].join('\n');
}

function geminiCall(prompt) {
  const key = prop('GEMINI_API_KEY');
  if (!key) throw new Error('GEMINI_API_KEY is not set in Script Properties.');
  const res = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models/' + sugModel() + ':generateContent', {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: {'x-goog-api-key': key},
    payload: JSON.stringify({contents: [{parts: [{text: prompt}]}],
      generationConfig: {responseMimeType: 'application/json', temperature: 0.8}})
  });
  if (res.getResponseCode() !== 200) {
    throw new Error('Gemini returned ' + res.getResponseCode() + '. Check the key, the model name and your daily quota.');
  }
  const data = JSON.parse(res.getContentText());
  const cand = data.candidates && data.candidates[0];
  const text = cand && cand.content && cand.content.parts && cand.content.parts[0] && cand.content.parts[0].text;
  if (!text) throw new Error('Gemini returned no text.');
  try { return JSON.parse(text); }
  catch (_) { throw new Error('Gemini returned invalid JSON.'); }
}

/* Generates drafts until the queue is full, the daily ceiling is hit, or the call budget runs out */
function suggestRun(force) {
  if (!force && !sugEnabled()) return {skipped: 'daily run is off'};
  const pending = pendingCount();
  if (pending >= SUG_QUEUE_MAX) return {skipped: 'queue full', pending};
  const profile = sugProfile();
  const examples = profile.decks.filter(d => d.cards.length);
  if (examples.length < SUG_MIN_EXAMPLES) {
    return {skipped: 'needs ' + SUG_MIN_EXAMPLES + ' library decks with cards', examples: examples.length};
  }

  const takenDecks = new Set(), takenFronts = new Set();
  profile.decks.forEach(d => {
    takenDecks.add(String(d.name).trim().toLowerCase());
    d.cards.forEach(c => takenFronts.add(String(c.front).trim().toLowerCase()));
  });
  rows('Suggestions').filter(s => s.Status === 'Pending').forEach(s => {
    const p = sugPayload(s);
    if (!p) return;
    takenDecks.add(String(p.name || '').trim().toLowerCase());
    (p.cards || []).forEach(c => takenFronts.add(String(c.front || '').trim().toLowerCase()));
  });

  const need = Math.min(SUG_QUEUE_MAX - pending, SUG_DAILY_MAX);
  let added = 0, rejected = 0, calls = 0;
  while (added < need && calls < SUG_MAX_CALLS) {
    const want = Math.min(SUG_BATCH, need - added);
    const sample = shuffle(examples).slice(0, 12);
    const data = geminiCall(sugPrompt({topics: profile.topics, sample}, want,
      [...takenDecks].slice(0, 400), [...takenFronts].slice(0, 600)));
    calls++;
    const list = Array.isArray(data && data.decks) ? data.decks : [];
    if (!list.length) break;

    list.forEach(raw => {
      if (added >= need) return;
      let draft;
      try { draft = sugCheck(raw); }
      catch (_) { rejected++; return; }
      const key = draft.name.toLowerCase();
      if (takenDecks.has(key)) { rejected++; return; }
      /* Drop only the duplicate cards, keep the rest of the deck */
      draft.cards = draft.cards.filter(c => !takenFronts.has(c.front.toLowerCase()));
      if (!draft.cards.length) { rejected++; return; }
      takenDecks.add(key);
      draft.cards.forEach(c => takenFronts.add(c.front.toLowerCase()));
      appendRow('Suggestions', {SuggestionID: uid(), Status: 'Pending', CreatedAt: now(), ReviewedAt: '',
        TopicName: draft.topic, DeckName: draft.name, Payload: JSON.stringify(draft), Source: 'gemini', Error: ''});
      added++;
    });
  }
  logAct('ADMIN', 'suggestions generated', added + ' added, ' + rejected + ' dropped, ' + calls + ' call(s)');
  return {added, rejected, calls, pending: pending + added};
}

/* Time-driven trigger entry point. Run sugInstallTrigger() once from the editor. */
function suggestTrigger() {
  const lock = LockService.getScriptLock();
  try { lock.waitLock(20000); suggestRun(false); }
  catch (err) { logAct('ADMIN', 'suggestion run failed', err.message); }
  finally { try { lock.releaseLock(); } catch (_) {} }
}

function sugInstallTrigger() {
  ScriptApp.getProjectTriggers()
    .filter(t => t.getHandlerFunction() === 'suggestTrigger')
    .forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('suggestTrigger').timeBased().everyDays(1).atHour(SUG_TRIGGER_HOUR).create();
  Logger.log('Daily suggestion trigger installed.');
}

/* Turns a pending draft into a real library deck with its cards */
function sugAcceptDraft(s) {
  const d = sugCheck(sugPayload(s));
  if (rows('Decks').some(x => x.UserID === LIB && String(x.Name).trim().toLowerCase() === d.name.toLowerCase())) {
    throw new Error('A library deck with that name already exists.');
  }
  let topic = rows('Topics').find(t => t.UserID === LIB && String(t.Name).trim().toLowerCase() === d.topic.toLowerCase());
  if (!topic) {
    topic = {TopicID: uid(), UserID: LIB, ParentID: '', Name: d.topic, Type: 'topic', CreatedAt: now()};
    appendRow('Topics', topic);
  }
  const deck = {DeckID: uid(), UserID: LIB, TopicID: topic.TopicID, Name: d.name, CardLimit: MAX_CARDS,
    Open: false, OpenedAt: '', CreatedAt: now(), SourceDeckID: ''};
  appendRow('Decks', deck);
  d.cards.forEach(c => {
    const card = {CardID: uid(), DeckID: deck.DeckID, UserID: LIB, Front: c.front, Back: c.blocks.join('\n'), Note: '',
      Level: 1, Streak: 0, GoalSeconds: 0, BestSeconds: '', Attempts: 0, LastShownAt: '', Level3QueuePos: 0,
      WordCount: c.blocks.length, CreatedAt: now(), SourceCardID: ''};
    appendRow('Cards', card);
    appendRows('Words', c.blocks.map((t, i) => ({WordID: uid(), CardID: card.CardID, Position: i + 1, Text: t})));
  });
  return d;
}

function pendingSuggestion(id) {
  const s = rows('Suggestions').find(x => x.SuggestionID === id);
  if (!s || s.Status !== 'Pending') throw new Error('Draft not found or already reviewed.');
  return s;
}

Object.assign(ADMIN, {
  sugStatus: () => {
    const profile = sugProfile();
    return {
      enabled: sugEnabled(), pending: pendingCount(), queueMax: SUG_QUEUE_MAX,
      examples: profile.decks.filter(d => d.cards.length).length,
      model: sugModel(), hasKey: !!prop('GEMINI_API_KEY')
    };
  },

  sugList: () => rows('Suggestions').filter(s => s.Status === 'Pending')
    .sort((a, b) => Number(a.CreatedAt) - Number(b.CreatedAt))
    .map(s => ({id: s.SuggestionID, draft: sugPayload(s)}))
    .filter(x => x.draft),

  sugSetEnabled: b => {
    PropertiesService.getScriptProperties().setProperty('SUG_ENABLED', b.enabled === true ? 'true' : 'false');
    logAct('ADMIN', 'suggestions ' + (b.enabled === true ? 'on' : 'off'));
    return {};
  },

  sugRunNow: () => suggestRun(true),

  sugUpdate: b => {
    const s = pendingSuggestion(b.id);
    const d = sugCheck(b.draft);
    s.TopicName = d.topic; s.DeckName = d.name; s.Payload = JSON.stringify(d);
    updateRow('Suggestions', s);
    return {};
  },

  sugAccept: b => {
    const s = pendingSuggestion(b.id);
    const d = sugAcceptDraft(s);
    s.Status = 'Accepted'; s.ReviewedAt = now();
    updateRow('Suggestions', s);
    logAct('ADMIN', 'suggestion accepted', d.name);
    return {};
  },

  sugReject: b => {
    const s = pendingSuggestion(b.id);
    s.Status = 'Rejected'; s.ReviewedAt = now();
    updateRow('Suggestions', s);
    logAct('ADMIN', 'suggestion rejected', s.DeckName);
    return {};
  }
});
/* Temporary stub until the Suggestions UI is added */
function sugView() { return '<h1>Suggestions</h1><p class="muted">Coming next.</p>'; }
