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
  Decks: ['DeckID','UserID','TopicID','Name','CardLimit','Open','OpenedAt','CreatedAt','SourceDeckID',
    /* learner copies: */ 'AssignMode','AssignOrder','UnassignedAt', /* library decks: */ 'AutoAssign'],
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
  /* sugRunNow waits for Gemini, so it takes the lock itself, only while it saves */
  const writes = body.action !== 'getData' && body.action !== 'sugRunNow';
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
      return userData(b.userId, cleanDate(b.localDate), true);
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

/* Which decks a learner sees.
   - Unassigned copies are hidden but kept, so their history stays.
   - Up to MAX_DECKS unfinished decks show at once. Personal decks are always there; assigned decks fill the free
     places in the admin's order, and a mastered deck frees its place for the next in line.
   - Override: while an unfinished assigned deck has mode 'override', personal decks are hidden. */
const isAssigned = d => !!d.SourceDeckID && !d.UnassignedAt;
const byOrder = (a, b) => (Number(a.AssignOrder) || 0) - (Number(b.AssignOrder) || 0) || (Number(a.CreatedAt) || 0) - (Number(b.CreatedAt) || 0);
function deckPlan(decks, info) {
  const stage = d => info[d.DeckID].stage;
  const active = decks.filter(d => !d.UnassignedAt);
  const assigned = active.filter(isAssigned).sort(byOrder);
  const todo = assigned.filter(d => stage(d) !== 'mastered' && stage(d) !== 'empty');
  const override = todo.some(d => d.AssignMode === 'override');
  const personal = active.filter(d => !isAssigned(d));
  const used = override ? 0 : personal.filter(d => d.Name !== LOST_DECK && stage(d) !== 'mastered').length;
  const current = todo.slice(0, Math.max(0, MAX_DECKS - used));
  const visible = new Set([...(override ? [] : personal), ...assigned.filter(d => stage(d) === 'mastered'), ...current].map(d => d.DeckID));
  return {visible, assigned, override, waiting: todo.length - current.length};
}

/* A learner may create a new deck only while they have fewer than MAX_DECKS (Lost Cards excluded),
   or when every one of their decks is Mastered. */
function canCreateDeck(u) {
  const ds = rows('Decks').filter(d => d.UserID === u.UserID && d.Name !== LOST_DECK && !d.UnassignedAt);
  const cards = rows('Cards').filter(c => c.UserID === u.UserID);
  const info = evaluate(ds, cards);
  const plan = deckPlan(ds, info);
  if (plan.override || plan.waiting) return false; /* the next place belongs to an assigned deck */
  if (ds.length < MAX_DECKS) return true;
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
  if (isAssigned(deck)) throw new Error('This deck was assigned to you, so it cannot be deleted.');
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

/* A deck that was hidden or unassigned meanwhile is still accepted here: the phone app may be sending
   practice that was done offline before the change, and it belongs in the learner's history. */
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
function userData(userId, localDate, forAdmin) {
  const decks0 = rows('Decks').filter(d => d.UserID === userId);
  const cards0 = rows('Cards').filter(c => c.UserID === userId);
  const sess0 = rows('Sessions').filter(s => s.UserID === userId);
  const atts = rows('Attempts').filter(a => a.UserID === userId);
  const info = evaluate(decks0, cards0);
  const plan = deckPlan(decks0, info);
  const shown = d => forAdmin ? !d.UnassignedAt : plan.visible.has(d.DeckID);
  const sum = (arr, k) => arr.reduce((t, x) => t + (Number(x[k]) || 0), 0);
  return {
    topics: rows('Topics').filter(t => t.UserID === userId).map(pub),
    decks: decks0.filter(shown).map(d => ({...pub(d), ...info[d.DeckID]})),
    /* Names only, so history can still name decks that are hidden or unassigned */
    hiddenDecks: decks0.filter(d => !shown(d)).map(d => ({DeckID: d.DeckID, Name: d.Name})),
    noNewDecks: plan.override || plan.waiting > 0,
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
        OpenDecks: myDecks.filter(d => info[d.DeckID].open && !d.UnassignedAt).map(d => ({name: d.Name, stage: info[d.DeckID].stage}))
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
    const salt = uid(), userId = uid();
    appendRow('Users', {UserID: userId, Username: username, DisplayName: displayName, PasswordHash: hashPw(salt, pw), Salt: salt,
      Role: 'learner', Active: true, CreatedAt: now(), LastLogin: '', FailedLogins: 0, LockedUntil: 0});
    logAct('ADMIN', 'learner created', username);
    autoAssign(userId);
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
  addCards([card]);
  /* Learners who already have this deck get the new card too, if their copy has room */
  const all = rows('Cards');
  addCards(rows('Decks').filter(d => d.SourceDeckID === deck.DeckID && isAssigned(d))
    .filter(d => all.filter(c => c.DeckID === d.DeckID).length < MAX_CARDS)
    .map(d => copyCard(card, d)));
  logAct('ADMIN', 'library card created', front);
  return {};
}

Object.assign(ADMIN, {
  libData: () => libData(),
  libSaveTopic: b => libSaveTopic(b),
  libSaveDeck: b => libSaveDeck(b),
  libSaveCard: b => libSaveCard(b)
});
/* ---------- Assignments: giving library decks to learners ---------- */
/* Each learner gets their own copy of the deck (SourceDeckID) and its cards (SourceCardID), with separate progress.
   Unassigning hides the copy and keeps it. Assigning the same deck again brings that copy back with its progress. */
const cleanMode = m => m === 'override' ? 'override' : 'add';

/* Saves cards and their answer boxes together */
function addCards(cards) {
  appendRows('Cards', cards);
  appendRows('Words', [].concat(...cards.map(c => parseWords(c.Back).map((t, i) => ({WordID: uid(), CardID: c.CardID, Position: i + 1, Text: t})))));
}
const copyCard = (src, deck) => ({CardID: uid(), DeckID: deck.DeckID, UserID: deck.UserID, Front: src.Front, Back: src.Back, Note: src.Note,
  Level: 1, Streak: 0, GoalSeconds: 0, BestSeconds: '', Attempts: 0, LastShownAt: '', Level3QueuePos: 0,
  WordCount: src.WordCount, CreatedAt: now(), SourceCardID: src.CardID});

/* Adds the assignment columns to the live Sheet the first time they are needed */
function needAssignCols() {
  const h = header('Decks');
  if (SCHEMA.Decks.some(k => !h.includes(k))) ensureSheet('Decks');
}

function libDeck(id) {
  const d = rows('Decks').find(x => x.DeckID === id && x.UserID === LIB);
  if (!d) throw new Error('Deck not found.');
  return d;
}

/* Gives one library deck to several learners. orderOf(userId) is optional; the default is the end of the learner's line. */
function assignDeck(src, userIds, mode, orderOf) {
  if (!userIds.length) return;
  const cards = rows('Cards').filter(c => c.DeckID === src.DeckID);
  if (!cards.length) throw new Error('"' + src.Name + '" has no cards yet. Add cards before assigning it.');
  const decks = rows('Decks'), topics = rows('Topics');
  const libTopic = topics.find(t => t.TopicID === src.TopicID && t.UserID === LIB);
  const newTopics = [], newDecks = [];
  userIds.forEach(userId => {
    const mine = decks.filter(d => d.UserID === userId);
    const order = orderOf ? orderOf(userId) : Math.max(0, ...mine.filter(isAssigned).map(d => Number(d.AssignOrder) || 0)) + 1;
    const old = mine.find(d => d.SourceDeckID === src.DeckID);
    if (old) {
      Object.assign(old, {UnassignedAt: '', AssignMode: mode, AssignOrder: order});
      updateRow('Decks', old);
      return;
    }
    /* The copy goes in the learner's topic of the same name, created if needed */
    let topic = null;
    if (libTopic) {
      const same = t => t.UserID === userId && String(t.Name).trim().toLowerCase() === String(libTopic.Name).trim().toLowerCase();
      topic = topics.find(same);
      if (!topic) {
        topic = {TopicID: uid(), UserID: userId, ParentID: '', Name: libTopic.Name, Type: 'topic', CreatedAt: now()};
        newTopics.push(topic);
      }
    }
    newDecks.push({DeckID: uid(), UserID: userId, TopicID: topic ? topic.TopicID : '', Name: src.Name, CardLimit: MAX_CARDS,
      Open: true, OpenedAt: now(), CreatedAt: now(), SourceDeckID: src.DeckID, AssignMode: mode, AssignOrder: order, UnassignedAt: '', AutoAssign: ''});
  });
  appendRows('Topics', newTopics);
  appendRows('Decks', newDecks);
  addCards([].concat(...newDecks.map(d => cards.map(c => copyCard(c, d)))));
}

function unassignCopies(copies) {
  copies.forEach(d => { d.UnassignedAt = now(); updateRow('Decks', d); });
}

/* New learners receive every deck whose "new learners" switch is on */
function autoAssign(userId) {
  rows('Decks').filter(d => d.UserID === LIB && d.AutoAssign).sort((a, b) => Number(a.CreatedAt) - Number(b.CreatedAt)).forEach(d => {
    if (rows('Cards').some(c => c.DeckID === d.DeckID)) assignDeck(d, [userId], cleanMode(d.AutoAssign));
  });
}

const learnerRow = id => {
  const u = rows('Users').find(x => x.UserID === id && x.Role === 'learner');
  if (!u) throw new Error('Learner not found.');
  return u;
};
function learnerCopyCard(b) {
  const c = rows('Cards').find(x => x.CardID === b.cardId && x.UserID !== LIB);
  if (!c) throw new Error('Card not found.');
  return c;
}

Object.assign(ADMIN, {
  /* Who has this deck */
  asgDeck: b => {
    const src = libDeck(b.deckId), copies = rows('Decks').filter(d => d.SourceDeckID === src.DeckID && isAssigned(d));
    return {deckId: src.DeckID, name: src.Name, auto: src.AutoAssign ? cleanMode(src.AutoAssign) : '',
      assigned: copies.map(d => ({userId: d.UserID, mode: cleanMode(d.AssignMode)}))};
  },

  /* Saves the full list of learners for one deck. mode applies to learners being added. */
  asgSaveDeck: b => {
    needAssignCols();
    const src = libDeck(b.deckId), want = new Set(Array.isArray(b.userIds) ? b.userIds : []), mode = cleanMode(b.mode);
    const learners = new Set(rows('Users').filter(u => u.Role === 'learner').map(u => u.UserID));
    const copies = rows('Decks').filter(d => d.SourceDeckID === src.DeckID && isAssigned(d));
    const have = new Set(copies.map(d => d.UserID));
    const add = [...want].filter(id => learners.has(id) && !have.has(id)), drop = copies.filter(d => !want.has(d.UserID));
    const auto = b.auto === true ? mode : '';
    if ((add.length || auto) && !rows('Cards').some(c => c.DeckID === src.DeckID)) {
      throw new Error('"' + src.Name + '" has no cards yet. Add cards before assigning it.');
    }
    unassignCopies(drop);
    assignDeck(src, add, mode);
    if (String(src.AutoAssign || '') !== auto) { src.AutoAssign = auto; updateRow('Decks', src); }
    logAct('ADMIN', 'deck assigned', src.Name + ': ' + add.length + ' added, ' + drop.length + ' removed' + (auto ? ', all new learners' : ''));
    return {added: add.length, removed: drop.length};
  },

  /* Saves one learner's assigned decks, in order. mode applies to all of them. */
  asgSaveLearner: b => {
    needAssignCols();
    const u = learnerRow(b.userId), ids = [...new Set(Array.isArray(b.deckIds) ? b.deckIds : [])], mode = cleanMode(b.mode);
    const copies = rows('Decks').filter(d => d.UserID === u.UserID && isAssigned(d));
    const have = new Map(copies.map(d => [d.SourceDeckID, d]));
    const fresh = ids.filter(id => !have.has(id)).map(libDeck), cards = rows('Cards');
    fresh.forEach(d => { if (!cards.some(c => c.DeckID === d.DeckID)) throw new Error('"' + d.Name + '" has no cards yet. Add cards before assigning it.'); });
    const drop = copies.filter(d => !ids.includes(d.SourceDeckID));
    unassignCopies(drop);
    ids.forEach((id, i) => {
      const d = have.get(id);
      if (d && (Number(d.AssignOrder) !== i + 1 || d.AssignMode !== mode)) { d.AssignOrder = i + 1; d.AssignMode = mode; updateRow('Decks', d); }
    });
    fresh.forEach(src => assignDeck(src, [u.UserID], mode, () => ids.indexOf(src.DeckID) + 1));
    logAct('ADMIN', 'assigned decks saved', u.Username + ': ' + fresh.length + ' added, ' + drop.length + ' removed');
    return {added: fresh.length, removed: drop.length};
  },

  asgUnassign: b => {
    const d = rows('Decks').find(x => x.DeckID === b.deckId && isAssigned(x));
    if (!d) throw new Error('Deck not found.');
    unassignCopies([d]);
    logAct('ADMIN', 'deck unassigned', learnerRow(d.UserID).Username + ': ' + d.Name);
    return {};
  },

  /* Changes one learner's card only. It is unlinked, so later library edits do not overwrite it. */
  asgSaveCopyCard: b => {
    const front = String(b.front || '').trim(), words = parseWords(b.back);
    if (!front || !words.length) throw new Error('Question and answer are required.');
    const c = learnerCopyCard(b);
    Object.assign(c, {Front: front, Back: words.join('\n'), WordCount: words.length, SourceCardID: ''});
    updateRow('Cards', c);
    replaceWords(c.CardID, words);
    logAct('ADMIN', 'learner card edited', front);
    return {};
  },

  asgDeleteCopyCard: b => {
    const c = learnerCopyCard(b);
    deleteRows('Words', rows('Words').filter(w => w.CardID === c.CardID));
    deleteRows('Cards', [c]);
    logAct('ADMIN', 'learner card deleted', c.Front);
    return {};
  },

  adminLearnerDecks: b => {
    const u = learnerRow(b.userId), all = rows('Decks');
    const mine = all.filter(d => d.UserID === u.UserID), cards = rows('Cards').filter(c => c.UserID === u.UserID);
    const info = evaluate(mine, cards), plan = deckPlan(mine, info);
    const libDecks = all.filter(d => d.UserID === LIB), libTopics = rows('Topics').filter(t => t.UserID === LIB);
    return plan.assigned.map(d => {
      const src = libDecks.find(x => x.DeckID === d.SourceDeckID), topic = src && libTopics.find(t => t.TopicID === src.TopicID);
      const i = info[d.DeckID];
      return {deckId: d.DeckID, sourceId: d.SourceDeckID, name: d.Name, topic: topic ? topic.Name : 'No topic', mode: cleanMode(d.AssignMode),
        stage: i.stage, open: i.open, count: i.count, visible: plan.visible.has(d.DeckID),
        cards: cards.filter(c => c.DeckID === d.DeckID).map(c => ({cardId: c.CardID, front: c.Front, back: c.Back, level: +c.Level}))};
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
const SUG_BATCH = 2;          /* decks per Gemini call: small, so each answer arrives quickly */
const SUG_MAX_CALLS = 8;      /* Gemini calls per daily run */
const SUG_ASK_CARDS = 13;     /* asked for per deck, so 10 remain after repeats are dropped */
const SUG_MAX_BLOCKS = 16;
const SUG_TRIGGER_HOUR = 6;
const SUG_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite']; /* the second is used if Google retires the first */

SCHEMA.Suggestions = ['SuggestionID','Status','CreatedAt','ReviewedAt','TopicName','DeckName','Payload','Source','Error'];
['Payload','TopicName','DeckName','Source','Error'].forEach(k => TEXT_COLS.add(k));

const sugEnabled = () => prop('SUG_ENABLED') === 'true';
const sugModels = () => prop('GEMINI_MODEL') ? [prop('GEMINI_MODEL')] : SUG_MODELS;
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

/* Shown to Gemini while the library is small. It is the format of the admin's own cards. */
const SUG_EXAMPLE = {topic: 'Money words', name: 'Money definitions', cards: [
  {front: 'What is the definition of Expense?', blocks: ['1. Money spent', 'to purchase goods,', 'services, or resources.', '2. An amount of money', 'required to maintain', 'or operate something.']},
  {front: 'What is the definition of Budget?', blocks: ['1. A financial plan', 'that estimates', 'how much money', 'will be earned', 'and spent', 'over a specific period.', '2. The amount of spending', 'available', 'or allocated', 'for a particular purpose.']}
]};

function sugPrompt(ctx, n, takenDecks, takenFronts, theme) {
  return [
    'You write vocabulary decks for an English speaking-practice app. Learners read a question, then say the answer out loud from memory.',
    'Structure: a Topic (for example "Money words") holds Decks. A Deck is one sub-topic of it (for example "Income") and its cards cover the words of that family (for example salary, wage, bonus).',
    'Each card asks for the definition of one word. The front copies the wording of the example cards, such as "What is the definition of Expense?".',
    'The blocks are the definition itself, cut into short spoken chunks of 1 to 5 words, in order, so that reading them one after the other gives the full definition. Use one or two numbered senses, like the examples, and 4 to 12 blocks per card. Use plain, accurate English.',
    `Write exactly ${n} new deck${n === 1 ? '' : 's'} with exactly ${SUG_ASK_CARDS} cards each. Every card must be about a different word.`,
    theme ? 'The admin asked for decks about: ' + JSON.stringify(theme) + '. Every deck must be about that.'
      : 'Place a deck under an existing topic when it fits; otherwise propose a new, useful topic. Vary the topics.',
    'Existing topics: ' + JSON.stringify(ctx.topics),
    'Example decks. Copy their style: ' + JSON.stringify(ctx.sample),
    'Do not use these deck names: ' + JSON.stringify(takenDecks),
    'Do not use these card questions: ' + JSON.stringify(takenFronts),
    'Respond with JSON only, in this shape: {"decks":[{"topic":"...","name":"...","cards":[{"front":"...","blocks":["...","..."]}]}]}'
  ].join('\n');
}

/* The exact shape Gemini must answer in */
const SUG_SCHEMA = (() => {
  const text = {type: 'string'}, list = items => ({type: 'array', items});
  const shape = props => ({type: 'object', properties: props, required: Object.keys(props)});
  return shape({decks: list(shape({topic: text, name: text, cards: list(shape({front: text, blocks: list(text)}))}))});
})();

/* Reads the JSON even when the model wraps it in a code fence or adds a sentence around it. Returns null if it can't. */
function sugParse(text) {
  const t = String(text), tries = [t];
  [['{', '}'], ['[', ']']].forEach(([open, close]) => {
    const from = t.indexOf(open), to = t.lastIndexOf(close);
    if (from >= 0 && to > from) tries.push(t.slice(from, to + 1));
  });
  for (const x of tries) {
    try {
      const v = JSON.parse(x);
      if (Array.isArray(v)) return {decks: v};
      if (v && Array.isArray(v.decks)) return v;
      if (v && Array.isArray(v.cards)) return {decks: [v]};
    } catch (_) { /* try the next form */ }
  }
  return null;
}

function geminiFetch(model, key, prompt, withSchema) {
  const config = {responseMimeType: 'application/json'};
  if (withSchema) config.responseJsonSchema = SUG_SCHEMA;
  return UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent', {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: {'x-goog-api-key': key},
    payload: JSON.stringify({contents: [{parts: [{text: prompt}]}], generationConfig: config})
  });
}

function geminiOnce(prompt) {
  const key = prop('GEMINI_API_KEY');
  if (!key) throw new Error('GEMINI_API_KEY is not set in Script Properties.');
  let res, code;
  for (const model of sugModels()) {
    res = geminiFetch(model, key, prompt, true);
    code = res.getResponseCode();
    if (code === 400) { /* a model that does not know the schema setting */
      res = geminiFetch(model, key, prompt, false);
      code = res.getResponseCode();
    }
    if (code !== 404) break;
  }
  if (code === 429) throw new Error('The free Gemini limit is used up for now. Try again later.');
  if (code === 400 || code === 401 || code === 403) throw new Error('Gemini refused the request (' + code + '). Check GEMINI_API_KEY in Script Properties.');
  if (code !== 200) throw new Error('Gemini is not answering (' + code + '). Try again in a few minutes.');
  const data = JSON.parse(res.getContentText());
  const cand = (data.candidates && data.candidates[0]) || {};
  const text = ((cand.content && cand.content.parts) || []).filter(p => p.text && !p.thought).map(p => p.text).join('');
  const answer = text ? sugParse(text) : null;
  /* For the script's own log: why an answer could not be read. It holds vocabulary text only. */
  if (!answer) console.log('Unreadable Gemini answer. finishReason: ' + cand.finishReason + ', length: ' + text.length +
    ', start: ' + text.slice(0, 300) + ' ... end: ' + text.slice(-300));
  return answer;
}

function geminiCall(prompt) {
  const answer = geminiOnce(prompt) || geminiOnce(prompt); /* one bad answer is not worth stopping for */
  if (!answer) throw new Error('Gemini returned an unreadable answer twice. Try again in a few minutes.');
  return answer;
}

function withLock(f) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try { return f(); } finally { lock.releaseLock(); }
}

/* Deck names and questions already in the library or waiting for review */
function sugTaken(profile) {
  const decks = new Set(), fronts = new Set(), low = x => String(x || '').trim().toLowerCase();
  const add = (name, cards) => { decks.add(low(name)); (cards || []).forEach(c => fronts.add(low(c.front))); };
  profile.decks.forEach(d => add(d.name, d.cards));
  rows('Suggestions').forEach(s => {
    if (s.Status === 'Rejected') return decks.add(low(s.DeckName)); /* not proposed again */
    const p = s.Status === 'Pending' ? sugPayload(s) : null;
    if (p) add(p.name, p.cards);
  });
  return {decks, fronts};
}

/* Turns one raw deck into a draft of exactly MAX_CARDS new cards, or returns null */
function sugDraft(raw, taken) {
  const seen = new Set(taken.fronts);
  const cards = (raw && Array.isArray(raw.cards) ? raw.cards : []).filter(c => {
    const k = String((c && c.front) || '').trim().toLowerCase();
    if (!k || seen.has(k)) return false;
    try { sugCheck({topic: 'x', name: 'x', cards: [c]}); } catch (_) { return false; }
    seen.add(k);
    return true;
  }).slice(0, MAX_CARDS);
  if (cards.length < MAX_CARDS) return null;
  try {
    const d = sugCheck({topic: raw.topic, name: raw.name, cards});
    return taken.decks.has(d.name.toLowerCase()) ? null : d;
  } catch (_) { return null; }
}

/* One Gemini call. The lock is held only while saving, so learners can keep practising meanwhile. */
function suggestStep(theme, want) {
  const profile = sugProfile(), taken = sugTaken(profile);
  const examples = profile.decks.filter(d => d.cards.length);
  const sample = examples.length ? shuffle(examples).slice(0, 6) : [SUG_EXAMPLE];
  const data = geminiCall(sugPrompt({topics: profile.topics, sample}, want, [...taken.decks].slice(0, 400), [...taken.fronts].slice(-600), theme));
  const list = Array.isArray(data && data.decks) ? data.decks : [];
  return withLock(() => {
    const now2 = sugTaken(sugProfile());
    let room = SUG_QUEUE_MAX - pendingCount(), added = 0;
    list.forEach(raw => {
      const draft = room > 0 ? sugDraft(raw, now2) : null;
      if (!draft) return;
      now2.decks.add(draft.name.toLowerCase());
      draft.cards.forEach(c => now2.fronts.add(c.front.toLowerCase()));
      appendRow('Suggestions', {SuggestionID: uid(), Status: 'Pending', CreatedAt: now(), ReviewedAt: '',
        TopicName: draft.topic, DeckName: draft.name, Payload: JSON.stringify(draft), Source: 'gemini', Error: ''});
      added++; room--;
    });
    logAct('ADMIN', 'suggestions generated', added + ' deck(s) added' + (theme ? ' about ' + theme : ''));
    return added;
  });
}

/* Daily run: fills the queue. From the admin console (now: true): one step per request, and the screen asks again. */
function suggestRun(o) {
  if (!o.now && !sugEnabled()) return {skipped: 'daily run is off'};
  withLock(() => ensureSheet('Suggestions'));
  const theme = String(o.theme || '').trim().slice(0, 120);
  let added = 0, pending = pendingCount();
  for (let calls = 0; pending < SUG_QUEUE_MAX && calls < (o.now ? 1 : SUG_MAX_CALLS); calls++) {
    const n = suggestStep(theme, Math.min(SUG_BATCH, SUG_QUEUE_MAX - pending));
    added += n; pending += n;
  }
  return {added, pending, queueMax: SUG_QUEUE_MAX};
}

/* Time-driven trigger entry point. Run sugInstallTrigger() once from the editor. */
function suggestTrigger() {
  try { suggestRun({}); }
  catch (err) { withLock(() => logAct('ADMIN', 'suggestion run failed', err.message)); }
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
  addCards(d.cards.map(c => ({CardID: uid(), DeckID: deck.DeckID, UserID: LIB, Front: c.front, Back: c.blocks.join('\n'), Note: '',
    Level: 1, Streak: 0, GoalSeconds: 0, BestSeconds: '', Attempts: 0, LastShownAt: '', Level3QueuePos: 0,
    WordCount: c.blocks.length, CreatedAt: now(), SourceCardID: ''})));
  return d;
}

function pendingSuggestion(id) {
  const s = rows('Suggestions').find(x => x.SuggestionID === id);
  if (!s || s.Status !== 'Pending') throw new Error('Draft not found or already reviewed.');
  return s;
}

Object.assign(ADMIN, {
  sugStatus: () => ({enabled: sugEnabled(), pending: pendingCount(), queueMax: SUG_QUEUE_MAX, hour: SUG_TRIGGER_HOUR,
    hasKey: !!prop('GEMINI_API_KEY')}),

  sugList: () => rows('Suggestions').filter(s => s.Status === 'Pending')
    .sort((a, b) => Number(a.CreatedAt) - Number(b.CreatedAt))
    .map(s => ({id: s.SuggestionID, draft: sugPayload(s)}))
    .filter(x => x.draft),

  sugSetEnabled: b => {
    if (b.enabled === true) sugInstallTrigger(); /* before saving, so the switch never says on without a schedule */
    PropertiesService.getScriptProperties().setProperty('SUG_ENABLED', b.enabled === true ? 'true' : 'false');
    logAct('ADMIN', 'suggestions ' + (b.enabled === true ? 'on' : 'off'));
    return {};
  },

  sugRunNow: b => suggestRun({now: true, theme: b.theme}),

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
