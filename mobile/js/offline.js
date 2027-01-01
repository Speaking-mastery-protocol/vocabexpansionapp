/***** Offline store and sync for learners *****
 * Every learner action runs on the phone first and is added to a list of changes.
 * When there is a connection, the changes are sent to the Apps Script in order, then a fresh copy is loaded.
 * The Apps Script (Code.gs) does not need any change: this file only calls actions it already has.
 *
 * What is stored per learner, in localStorage under "vetm.db.<username>":
 *   base     the last copy received from the server (all topics, decks and cards, and the last 10 sessions)
 *   ops      changes made on this phone that the server copy does not include yet
 *   map      id used on this phone -> id given by the server, for items created here
 *   rejected changes the server refused, kept until the learner has seen them
 * What the learner sees is always: base + ops.
 *
 * The rules in apply() are a copy of the learner rules in Code.gs. If you change them there
 * (levels, streaks, limits), change them here too. The server's answer always wins after a sync.
 */
const OFFLINE_KEEP = 10; /* sessions kept on the phone */

function createOffline(cfg) {
  /* cfg: storage, send(action, params), online(), hold(), onChange(), onAuth(message), today() */
  const LOST_DECK = 'Lost Cards', MAX_D = 3, MAX_C = 10, EXTRA_L3 = 3;
  const DECK_MSG = 'Focus on mastering all your existing decks before creating new ones.';
  const CARD_MSG = 'A deck can hold up to 10 cards.';
  const ACTIONS = new Set(['saveTopic', 'saveDeck', 'saveCard', 'deleteCard', 'deleteDeck', 'moveCard', 'setGoal',
    'openDeck', 'startSession', 'saveAttempt', 'finishSession']);
  /* Answers that mean "this change can never be accepted". Anything else is treated as temporary and retried. */
  const REFUSED = /not found|focus on mastering|up to 10 cards|has no words|mark every word|time goal|already practised|open this deck|no cards yet|at least one|cards from deleted decks|level 3 deck|cannot be deleted|required/i;
  const AUTH = /expired|account is unavailable/i;

  let user = '', older = {sessions: [], attempts: []}, syncing = null, tail = Promise.resolve(), gen = 0, retryAt = 0, fails = 0, problem = '', lastTry = 0;

  const SETTLE = cfg.settle === undefined ? 30000 : cfg.settle; /* time a request without an answer may still need on the server */

  const clone = o => JSON.parse(JSON.stringify(o));
  const newId = () => 'L_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  const isTrue = v => v === true || String(v).toUpperCase() === 'TRUE';
  const lines = t => String(t || '').split(/\r?\n/).map(x => x.trim()).filter(Boolean);
  const clamp = (v, a, b, d) => { const n = parseInt(v, 10); return isNaN(n) ? d : Math.min(b, Math.max(a, n)); };
  const shuffle = a => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

  /* ---------- Storage ---------- */
  const keyOf = u => 'vetm.db.' + String(u || '').trim().toLowerCase();
  const empty = () => ({v: 1, base: null, ops: [], map: {}, rejected: [], pulledAt: 0, more: 0});
  function read() {
    try { const d = JSON.parse(cfg.storage.getItem(keyOf(user)) || 'null'); if (d && d.v === 1) return d; } catch (e) {}
    return empty();
  }
  function write(db) {
    try { cfg.storage.setItem(keyOf(user), JSON.stringify(db)); }
    catch (e) { throw new Error('This phone has no storage space left for the app. Free some space, then try again.'); }
  }

  /* ---------- Rules (copy of Code.gs) ---------- */
  function stageOf(cs) {
    if (!cs.length) return 'empty';
    if (cs.every(c => +c.Level === 3)) return 'mastered';
    return cs.every(c => +c.Level >= 2) ? 'stage2' : 'stage1';
  }
  function evaluate(st) {
    const info = {};
    st.decks.forEach(d => {
      const cs = st.cards.filter(c => c.DeckID === d.DeckID), stage = stageOf(cs), lost = d.Name === LOST_DECK;
      const i = info[d.DeckID] = {stage, count: cs.length, open: !lost && isTrue(d.Open) && stage !== 'mastered', reason: null};
      if (lost) i.reason = 'Cards from deleted decks. Move them to a deck to practise.';
      else if (!i.count) i.reason = 'Add at least one card first.';
      else if (stage === 'mastered') i.reason = 'Level 3 deck. Still available to practise.';
      i.canOpen = !i.open && !i.reason;
      i.practisable = i.open || (stage === 'mastered' && !lost);
    });
    return info;
  }
  const must = (x, msg) => { if (!x) throw new Error(msg); return x; };

  /* Applies one change to a copy of the data. Throws the same messages as the server. */
  function apply(st, op) {
    const p = op.p, deckOf = id => must(st.decks.find(d => d.DeckID === id), 'Deck not found.');
    const cardOf = id => must(st.cards.find(c => c.CardID === id), 'Card not found.');
    const inDeck = id => st.cards.filter(c => c.DeckID === id);
    switch (op.k) {
      case 'saveTopic': {
        const Name = must(String(p.name || '').trim(), 'Topic name is required.');
        st.topics.push({TopicID: op.newId, ParentID: '', Name, Type: 'topic', CreatedAt: op.at});
        return {};
      }
      case 'saveDeck': {
        const Name = must(String(p.name || '').trim(), 'Deck name is required.');
        const mine = st.decks.filter(d => d.Name !== LOST_DECK), info = evaluate(st);
        if (st.noNewDecks) throw new Error(DECK_MSG);
        if (mine.length >= MAX_D && !mine.every(d => info[d.DeckID].stage === 'mastered')) throw new Error(DECK_MSG);
        if (p.topicId) must(st.topics.find(t => t.TopicID === p.topicId), 'Folder not found.');
        st.decks.push({DeckID: op.newId, TopicID: p.topicId || '', Name, CardLimit: MAX_C, Open: false, OpenedAt: '', CreatedAt: op.at});
        return {};
      }
      case 'saveCard': {
        const Front = String(p.front || '').trim(), Back = String(p.back || '').trim(), Note = String(p.note || '').trim();
        if (!Front || !Back) throw new Error('Question and answer are required.');
        const WordCount = lines(Back).length;
        if (p.id) { Object.assign(cardOf(p.id), {Front, Back, Note, WordCount}); return {}; }
        const deck = deckOf(p.deckId);
        if (deck.Name !== LOST_DECK && inDeck(deck.DeckID).length >= MAX_C) throw new Error(CARD_MSG);
        st.cards.push({CardID: op.newId, DeckID: deck.DeckID, Front, Back, Note, Level: 1, Streak: 0, GoalSeconds: 0,
          BestSeconds: '', Attempts: 0, LastShownAt: '', Level3QueuePos: 0, WordCount, CreatedAt: op.at});
        return {};
      }
      case 'deleteCard': { const c = cardOf(p.cardId); st.cards = st.cards.filter(x => x !== c); return {}; }
      case 'deleteDeck': {
        const deck = deckOf(p.deckId);
        if (deck.Name === LOST_DECK) throw new Error('The Lost Cards deck cannot be deleted.');
        if (deck.SourceDeckID) throw new Error('This deck was assigned to you, so it cannot be deleted.');
        let lost = st.decks.find(d => d.Name === LOST_DECK);
        if (!lost) {
          lost = {DeckID: op.newId, TopicID: '', Name: LOST_DECK, CardLimit: MAX_C, Open: false, OpenedAt: '', CreatedAt: op.at};
          st.decks.push(lost);
        }
        inDeck(deck.DeckID).forEach(c => { c.DeckID = lost.DeckID; });
        st.decks = st.decks.filter(d => d !== deck);
        return {};
      }
      case 'moveCard': {
        const c = cardOf(p.cardId), target = deckOf(p.deckId);
        if (c.DeckID === target.DeckID) return {};
        if (target.Name !== LOST_DECK && inDeck(target.DeckID).length >= MAX_C) throw new Error(CARD_MSG);
        c.DeckID = target.DeckID;
        return {};
      }
      case 'setGoal': { const c = cardOf(p.cardId); c.GoalSeconds = clamp(p.seconds, 1, 600, 15); return {card: clone(c)}; }
      case 'openDeck': {
        const deck = deckOf(p.deckId), i = evaluate(st)[deck.DeckID];
        if (i.open) return {};
        if (!i.canOpen) throw new Error(i.reason);
        deck.Open = true; deck.OpenedAt = op.at;
        return {};
      }
      case 'startSession': return applyStart(st, op, deckOf(p.deckId), cardOf);
      case 'saveAttempt': return applyAttempt(st, op, cardOf(p.cardId));
      case 'finishSession': {
        const s = must(st.sessions.find(x => x.SessionID === p.sessionId), 'Session not found.');
        if (s.Status === 'Active') { s.Status = p.Incomplete ? 'Incomplete' : 'Completed'; s.EndedAt = op.at; }
        return {};
      }
    }
    throw new Error('Unknown action.');
  }

  function applyStart(st, op, deck, cardOf) {
    const localDate = op.p.localDate, info = evaluate(st)[deck.DeckID];
    if (!info.practisable) throw new Error(info.reason || 'Open this deck before starting a session.');
    if (!info.count) throw new Error('This deck has no cards yet.');
    if (st.sessions.some(s => s.DeckID === deck.DeckID && s.LocalDate === localDate)) {
      throw new Error('You already practised this deck today. The next attempt opens tomorrow.');
    }
    if (!op.plan) { /* chosen once, then kept with the change */
      const cs = st.cards.filter(c => c.DeckID === deck.DeckID), queue = {};
      const plan = shuffle(cs).map(c => [c.CardID, 'L' + c.Level]);
      if (info.stage !== 'mastered') {
        const pool = cs.filter(c => +c.Level === 3).map(c => ({id: c.CardID, pos: +c.Level3QueuePos || 0})), chosen = [];
        while (chosen.length < EXTRA_L3 && chosen.length < pool.length) {
          let avail = pool.filter(c => c.pos === 0 && !chosen.includes(c));
          if (!avail.length) {
            pool.forEach(c => { c.pos = chosen.includes(c) ? 1 : 0; });
            avail = pool.filter(c => !chosen.includes(c));
          }
          const c = shuffle(avail)[0];
          c.pos = 1; chosen.push(c);
        }
        pool.forEach(c => { queue[c.id] = c.pos; });
        chosen.forEach(c => plan.splice(Math.floor(Math.random() * (plan.length + 1)), 0, [c.id, 'L3']));
      }
      op.plan = plan; op.queue = queue;
    }
    st.cards.forEach(c => { if (op.queue[c.CardID] !== undefined) c.Level3QueuePos = op.queue[c.CardID]; });
    const days = [...new Set(st.sessions.filter(s => s.DeckID === deck.DeckID).map(s => s.LocalDate).concat(localDate))].sort();
    st.sessions.push({SessionID: op.newId, DeckID: deck.DeckID, StartedAt: op.at, EndedAt: '', Status: 'Active',
      DayNumber: days.indexOf(localDate) + 1, LocalDate: localDate});
    const items = op.plan.filter(([id]) => st.cards.some(c => c.CardID === id)).map(([id, mode]) => {
      const c = cardOf(id), goal = Number(c.GoalSeconds) || 0;
      return {cardId: id, mode, level: +c.Level, front: c.Front, note: c.Note, words: lines(c.Back).map(text => ({text})),
        goal, limit: mode === 'L1' ? 90 : goal, needsGoal: mode !== 'L1' && goal <= 0};
    });
    return {sessionId: op.newId, dayNumber: days.indexOf(localDate) + 1, items};
  }

  function applyAttempt(st, op, card) {
    const p = op.p;
    must(st.sessions.find(x => x.SessionID === p.sessionId), 'Session not found.');
    const words = lines(card.Back), flags = (p.retrieved || []).map(v => v === true);
    if (flags.length !== words.length) throw new Error('Mark every word as Retrieved or Missed before saving.');
    const level = +card.Level, goal = Number(card.GoalSeconds) || 0;
    if (level >= 2 && goal <= 0) throw new Error('Set a time goal for this card first.');
    const limit = level === 1 ? 90 : goal, time = Math.max(0, Number(p.timeSeconds) || 0), timedOut = p.timedOut === true;
    const got = flags.filter(Boolean).length, total = words.length, allRight = got === total;
    const success = allRight && !timedOut && time <= limit;
    let next = level, streak = Number(card.Streak) || 0, promoted = false, dropped = false;
    if (level < 3) {
      streak = success ? streak + 1 : 0;
      if (streak >= 2) { next = level + 1; streak = 0; promoted = true; }
    } else if (success) streak = 0;
    else {
      streak += 1;
      if (streak >= 2) { next = 2; streak = 0; dropped = true; }
    }
    st.attempts.push({AttemptID: 'A_' + p.clientId, SessionID: p.sessionId, CardID: card.CardID, Mode: 'L' + level,
      StartedAt: Number(p.startedAt) || op.at, TimeSeconds: time, GoalSeconds: goal, Success: success, WordsRetrieved: got,
      WordsTotal: total, LevelBefore: level, LevelAfter: next, ClientID: p.clientId, retrieved: flags, words, timedOut});
    card.Level = next; card.Streak = streak; card.Attempts = (Number(card.Attempts) || 0) + 1; card.LastShownAt = op.at;
    if (allRight && !timedOut && (card.BestSeconds === '' || card.BestSeconds == null || time < Number(card.BestSeconds))) card.BestSeconds = time;
    if (next === 3 && level !== 3) card.Level3QueuePos = 0;
    return {attempt: {retrieved: got, total, time, success, limit, timedOut, levelBefore: level, levelAfter: next, streak, promoted, dropped},
      card: clone(card)};
  }

  function stateOf(db) {
    const st = db.base ? clone(db.base) : {topics: [], decks: [], cards: [], sessions: [], attempts: []};
    db.ops.forEach(op => { try { apply(st, op); } catch (e) {} });
    return st;
  }

  /* ---------- What the screens read and call ---------- */
  function view() {
    const db = read(), st = stateOf(db), info = evaluate(st), today = cfg.today();
    const have = new Set(st.sessions.map(s => s.SessionID)), extra = older.sessions.filter(s => !have.has(s.SessionID));
    const extraIds = new Set(extra.map(s => s.SessionID));
    const attempts = st.attempts.concat(older.attempts.filter(a => extraIds.has(a.SessionID)));
    return {
      topics: st.topics,
      decks: st.decks.map(d => ({...d, ...info[d.DeckID]})),
      cards: st.cards,
      hiddenDecks: st.hiddenDecks || [],
      noNewDecks: st.noNewDecks === true,
      sessions: st.sessions.concat(extra),
      attempts,
      attemptedToday: Object.fromEntries(st.sessions.filter(s => s.LocalDate === today).map(s => [s.DeckID, true])),
      trimmed: db.more > 0 && !older.sessions.length
    };
  }

  function act(action, params) {
    const db = read(), at = Date.now();
    must(db.base, 'Connect to the internet once so your decks can be saved on this phone.');
    const op = {id: newId(), k: action, p: clone(params), at};
    if (['saveTopic', 'saveDeck', 'startSession', 'deleteDeck'].includes(action) || (action === 'saveCard' && !params.id)) op.newId = newId();
    const res = apply(stateOf(db), op);
    db.ops.push(op);
    write(db);
    retryAt = 0;
    sync();
    return res;
  }

  /* A session interrupted by closing the app is closed as "Stopped early" the next time the app opens */
  function closeInterrupted() {
    const db = read();
    db.ops.filter(o => o.k === 'startSession' && !db.ops.some(f => f.k === 'finishSession' && f.p.sessionId === o.newId))
      .forEach(o => db.ops.push({id: newId(), k: 'finishSession', p: {sessionId: o.newId, partial: true, Incomplete: true}, at: Date.now()}));
    write(db);
  }

  /* ---------- Ids: this phone <-> server ---------- */
  const REF = ['id', 'topicId', 'deckId', 'cardId', 'sessionId'];
  const refsOf = op => REF.map(k => op.p[k]).filter(v => String(v || '').startsWith('L_'));
  const wire = (db, p) => { const o = {...p}; REF.forEach(k => { if (db.map[o[k]]) o[k] = db.map[o[k]]; }); return o; };
  const ID_COLS = ['TopicID', 'DeckID', 'CardID', 'SessionID'];

  /* Finds items created here in a fresh server copy, so they are neither lost nor created twice */
  function matchCreated(db, raw) {
    const known = new Set(Object.values(db.map)), rev = {};
    Object.entries(db.map).forEach(([l, r]) => { rev[r] = l; });
    if (db.base) [['topics', 'TopicID'], ['decks', 'DeckID'], ['cards', 'CardID']].forEach(([t, k]) => db.base[t].forEach(x => known.add(x[k])));
    const real = id => db.map[id] || id || '';
    const mine = new Set(db.ops.filter(o => o.k === 'saveAttempt').map(o => o.p.clientId));
    const take = (op, row, k) => { if (row) { db.map[op.newId] = row[k]; known.add(row[k]); op.done = true; } };
    db.ops.forEach(op => {
      if (!op.newId || db.map[op.newId] || !(op.sent || op.done)) return;
      const p = op.p, same = (a, b) => String(a || '').trim() === String(b || '').trim();
      if (op.k === 'saveTopic') take(op, raw.topics.find(t => !known.has(t.TopicID) && same(t.Name, p.name)), 'TopicID');
      if (op.k === 'saveDeck') take(op, raw.decks.find(d => !known.has(d.DeckID) && same(d.Name, p.name) && same(d.TopicID, real(p.topicId))), 'DeckID');
      if (op.k === 'saveCard') take(op, raw.cards.find(c => !known.has(c.CardID) && same(c.Front, p.front) && same(c.Back, p.back)), 'CardID');
      if (op.k === 'startSession') {
        take(op, raw.sessions.find(s => !known.has(s.SessionID) && s.DeckID === real(p.deckId) && s.LocalDate === p.localDate && s.Status === 'Active'
          && raw.attempts.every(a => a.SessionID !== s.SessionID || mine.has(a.ClientID))), 'SessionID');
      }
      if (op.k === 'deleteDeck' && op.done) {
        const lost = raw.decks.find(d => d.Name === LOST_DECK);
        if (lost && !rev[lost.DeckID] && !(db.base && db.base.decks.some(d => d.DeckID === lost.DeckID))) db.map[op.newId] = lost.DeckID;
      }
    });
    const got = new Set(raw.attempts.map(a => a.ClientID).filter(Boolean));
    db.ops.forEach(op => { if (op.k === 'saveAttempt' && got.has(op.p.clientId)) op.done = true; });
  }

  /* Loads a fresh server copy and keeps only the changes it does not include yet */
  async function pull(g) {
    const raw = normalise(await cfg.send('getData', {localDate: cfg.today()}));
    if (gen !== g) throw Object.assign(new Error('Signed out.'), {stop: true});
    const db = read();
    matchCreated(db, raw);
    db.ops = db.ops.filter(o => !o.done);
    db.ops.forEach(o => { delete o.sent; });
    /* Drop id pairs nothing uses any more */
    const live = new Set([].concat(raw.topics.map(x => x.TopicID), raw.decks.map(x => x.DeckID), raw.cards.map(x => x.CardID), raw.sessions.map(x => x.SessionID)));
    const wanted = new Set([].concat(...db.ops.map(refsOf)));
    Object.keys(db.map).forEach(l => { if (!live.has(db.map[l]) && !wanted.has(l)) delete db.map[l]; });
    const rev = Object.fromEntries(Object.entries(db.map).map(([l, r]) => [r, l]));
    const alias = row => { ID_COLS.forEach(k => { if (rev[row[k]]) row[k] = rev[row[k]]; }); return row; };
    ['topics', 'decks', 'cards', 'sessions', 'attempts'].forEach(t => raw[t].forEach(alias));

    const today = cfg.today(), key = s => String(s.LocalDate || '');
    const order = raw.sessions.slice().sort((a, b) => key(b).localeCompare(key(a)) || Number(b.StartedAt) - Number(a.StartedAt));
    const keep = new Set(order.filter((s, i) => i < OFFLINE_KEEP || key(s) === today).map(s => s.SessionID));
    const split = f => ({sessions: raw.sessions.filter(s => f(s.SessionID)), attempts: raw.attempts.filter(a => f(a.SessionID))});
    db.base = {topics: raw.topics, decks: raw.decks, cards: raw.cards, hiddenDecks: raw.hiddenDecks || [], noNewDecks: raw.noNewDecks === true, ...split(id => keep.has(id))};
    db.more = raw.sessions.length - keep.size;
    db.pulledAt = Date.now();
    write(db);
    older = split(id => !keep.has(id));
  }

  /* ---------- Sync ---------- */
  function refuse(db, op, why) {
    const st = stateOf(db), gone = new Set([op.id]);
    const ids = new Set(op.newId ? [op.newId] : []);
    db.ops.forEach(o => { if (!gone.has(o.id) && refsOf(o).some(r => ids.has(r) && !db.map[r])) { gone.add(o.id); if (o.newId) ids.add(o.newId); } });
    const name = (list, k, id, f) => { const x = st[list].find(y => y[k] === id); return x ? x[f] : ''; };
    const label = o => {
      const p = o.p;
      switch (o.k) {
        case 'saveTopic': return `New topic "${p.name}"`;
        case 'saveDeck': return `New deck "${p.name}"`;
        case 'saveCard': return `${p.id ? 'Edited card' : 'New card'} "${p.front}": ${lines(p.back).join(' / ')}`;
        case 'startSession': return `Practice of "${name('decks', 'DeckID', p.deckId, 'Name') || 'a deleted deck'}" on ${p.localDate}`;
        case 'saveAttempt': return `Attempt on "${name('cards', 'CardID', p.cardId, 'Front') || 'a deleted card'}"`;
        case 'setGoal': return `Time goal for "${name('cards', 'CardID', p.cardId, 'Front') || 'a deleted card'}"`;
        case 'moveCard': return `Moved card "${name('cards', 'CardID', p.cardId, 'Front') || 'a deleted card'}"`;
        case 'openDeck': return `Opened deck "${name('decks', 'DeckID', p.deckId, 'Name') || 'a deleted deck'}"`;
        default: return '';
      }
    };
    const practice = op.k === 'startSession';
    db.ops.filter(o => gone.has(o.id) && !(practice && o !== op)).forEach(o => {
      const what = label(o);
      if (what) db.rejected.push({what, why: practice && /already practised/i.test(why) ? 'This deck was already practised that day on another device.' : why});
    });
    db.ops = db.ops.filter(o => !gone.has(o.id));
    write(db);
  }

  async function push(g) {
    let sent = 0;
    for (;;) {
      if (gen !== g) throw Object.assign(new Error('Signed out.'), {stop: true});
      if (cfg.hold()) return sent;
      let db = read(), op = db.ops.find(o => !o.done);
      if (!op) return sent;
      /* An earlier try may have reached the server without an answer: look before sending again */
      const creates = op.newId && op.k !== 'deleteDeck';
      const loose = () => refsOf(op).some(r => !db.map[r]);
      if (op.sent && creates && Date.now() - op.sent < SETTLE) throw Object.assign(new Error('Waiting.'), {until: op.sent + SETTLE});
      if ((op.sent && creates) || loose()) {
        await pull(g);
        const id = op.id;
        db = read(); op = db.ops.find(o => o.id === id);
        if (!op) continue;
        if (loose()) { refuse(db, op, 'The item it belongs to is no longer there.'); continue; }
      }
      op.sent = Date.now();
      write(db);
      let res = null, err = null;
      try { res = await cfg.send(op.k, wire(db, op.p)); } catch (e) { err = e; }
      if (gen !== g) throw Object.assign(new Error('Signed out.'), {stop: true});
      const id = op.id;
      db = read(); op = db.ops.find(o => o.id === id);
      if (!op) continue;
      const alreadyGone = err && /not found/i.test(err.message) && (op.k === 'deleteCard' || op.k === 'deleteDeck' || op.k === 'finishSession');
      if (err && !alreadyGone) {
        if (AUTH.test(err.message)) { delete op.sent; write(db); } /* the server answered: nothing was saved */
        if (err.offline || AUTH.test(err.message) || !REFUSED.test(err.message)) throw err;
        refuse(db, op, err.message);
        continue;
      }
      op.done = true;
      if (op.k === 'startSession' && res) db.map[op.newId] = res.sessionId;
      write(db);
      sent++;
      cfg.onChange(false);
    }
  }

  async function syncLoop(g) {
    let first = true;
    for (;;) {
      const sent = await push(g);
      if (cfg.hold()) return;
      if (!sent && !first) return;
      await pull(g);
      first = false;
      if (!read().ops.some(o => !o.done)) return;
    }
  }

  /* Sends waiting changes and loads a fresh copy. Never throws; resolves true when everything is in step. */
  function sync() {
    if (!user || cfg.hold()) return Promise.resolve(false);
    if (syncing) return syncing;
    if (!cfg.online()) { problem = 'offline'; cfg.onChange(false); return Promise.resolve(false); }
    const g = gen, me = user, run = () => syncLoop(g);
    lastTry = Date.now();
    const locks = typeof navigator !== 'undefined' && navigator.locks;
    /* One sync at a time: across tabs with the browser's lock, and always within this page */
    const job = tail.then(() => locks ? locks.request('vetm.sync.' + keyOf(me), run) : run());
    tail = job.catch(() => {});
    const mine = syncing = Promise.resolve(job).then(() => { problem = ''; fails = 0; retryAt = 0; return true; }, err => {
      if (err.stop || gen !== g) return false;
      if (err.until) { retryAt = err.until; return false; }
      problem = err.offline ? 'offline' : AUTH.test(err.message) ? 'auth' : 'server';
      fails++;
      retryAt = Date.now() + Math.min(10 * 60000, 15000 * 2 ** Math.min(fails, 6));
      if (problem === 'auth') cfg.onAuth(err.message);
      return false;
    }).then(ok => {
      if (syncing === mine) syncing = null;
      if (gen !== g) return false;
      cfg.onChange(true);
      if (ok && read().ops.some(o => !o.done)) sync(); /* something changed in the last moment */
      return ok;
    });
    cfg.onChange(false);
    return mine;
  }

  return {
    ACTIONS, view, act, sync, closeInterrupted,
    open(name) { gen++; user = String(name || ''); older = {sessions: [], attempts: []}; problem = ''; fails = 0; retryAt = 0; lastTry = 0; syncing = null; },
    close(forget) { gen++; if (forget && user) cfg.storage.removeItem(keyOf(user)); user = ''; older = {sessions: [], attempts: []}; syncing = null; },
    ready: () => !!read().base,
    pending: () => read().ops.filter(o => !o.done).length,
    /* Regular check: send what is waiting, unless the last tries failed very recently */
    tick() { if (user && Date.now() >= retryAt && read().ops.some(o => !o.done)) sync(); },
    /* When the app comes back to the front */
    refresh() { if (user && Date.now() - lastTry > 20000) sync(); },
    takeRejected() { const db = read(), r = db.rejected; if (r.length) { db.rejected = []; write(db); } return r; },
    status: () => ({pending: read().ops.filter(o => !o.done).length, syncing: !!syncing, problem, pulledAt: read().pulledAt})
  };
}

/* The server stamps a synced session with the time it arrived. Show when the practice really began. */
function normalise(data) {
  const first = {};
  data.attempts.forEach(a => {
    const t = Number(a.StartedAt);
    if (t && !(first[a.SessionID] <= t)) first[a.SessionID] = t;
    delete a.RetrievedJson; delete a.WordsJson;
  });
  data.sessions.forEach(s => { if (first[s.SessionID] < Number(s.StartedAt)) s.StartedAt = first[s.SessionID]; });
  return data;
}

if (typeof module !== 'undefined') module.exports = {createOffline, normalise};
