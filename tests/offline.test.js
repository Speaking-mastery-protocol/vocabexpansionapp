/* node --test tests/offline.test.js   Checks mobile/js/offline.js against the real Code.gs rules. */
const test = require('node:test'), assert = require('node:assert');
const {createServer} = require('./fake-server.js');
const {createOffline} = require('../mobile/js/offline.js');

function setup() {
  const srv = createServer();
  const admin = srv.must({action: 'login', role: 'admin', username: 'boss', password: 'secret'}).token;
  srv.must({action: 'adminCreateLearner', token: admin, username: 'Ana', password: '12345'});
  const net = {day: '2026-01-01', mode: () => 'ok', log: []};
  const device = () => {
    const mem = {}, dev = {up: true, hold: false, auth: null, mem};
    const token = srv.must({action: 'login', role: 'learner', username: 'ana', password: '12345'}).token;
    dev.send = async (action, params) => {
      await null;
      const off = () => Object.assign(new Error('offline'), {offline: true});
      const mode = dev.up ? net.mode(action) : 'down';
      if (mode === 'down') throw off();
      if (mode === 'busy') throw new Error('Unexpected server response.');
      const r = srv.call(JSON.parse(JSON.stringify({action, token, ...params})));
      net.log.push(action);
      if (mode === 'lost') throw off(); /* the server did it, the phone never heard */
      if (!r.ok) throw new Error(r.error);
      return r.data;
    };
    dev.off = createOffline({settle: 0, storage: {getItem: k => mem[k] ?? null, setItem: (k, v) => { mem[k] = v; }, removeItem: k => { delete mem[k]; }},
      send: dev.send, online: () => dev.up, hold: () => dev.hold, today: () => net.day, onChange() {}, onAuth: m => { dev.auth = m; }});
    dev.off.open('ana');
    dev.token = token;
    return dev;
  };
  return {srv, net, admin, device};
}
const by = (v, t, k, x) => v[t].find(r => r[k] === x);
const outcome = p => { try { p(); return ''; } catch (e) { return e.message; } };
/* Same content, ignoring ids and times */
function shape(v) {
  const deck = id => (by(v, 'decks', 'DeckID', id) || {}).Name || '-', topic = id => (by(v, 'topics', 'TopicID', id) || {}).Name || '-';
  const sess = Object.fromEntries(v.sessions.map(s => [s.SessionID, s]));
  return {
    topics: v.topics.map(t => t.Name).sort(),
    decks: v.decks.map(d => [d.Name, topic(d.TopicID), d.stage, d.open, d.count, d.canOpen, d.practisable].join('|')).sort(),
    cards: v.cards.map(c => [c.Front, c.Back, c.Note, deck(c.DeckID), c.Level, c.Streak, c.GoalSeconds, c.BestSeconds, c.Attempts].join('|')).sort(),
    sessions: v.sessions.map(s => [deck(s.DeckID), s.LocalDate, s.Status, s.DayNumber].join('|')).sort(),
    attempts: v.attempts.map(a => [a.ClientID, a.Mode, a.Success, a.WordsRetrieved, a.LevelBefore, a.LevelAfter, a.TimeSeconds, a.StartedAt,
      sess[a.SessionID].LocalDate, JSON.stringify(a.retrieved), JSON.stringify(a.words)].join('|')).sort()
  };
}
const serverView = (e, d) => e.srv.must({action: 'getData', token: d.token, localDate: e.net.day});
function practise(e, d, deckId, good = () => true, finish = true) {
  const s = d.off.act('startSession', {deckId, localDate: e.net.day});
  s.items.forEach((it, i) => {
    if (by(d.off.view(), 'cards', 'CardID', it.cardId).Level > 1 && !by(d.off.view(), 'cards', 'CardID', it.cardId).GoalSeconds) d.off.act('setGoal', {cardId: it.cardId, seconds: 20});
    d.off.act('saveAttempt', {sessionId: s.sessionId, cardId: it.cardId, startedAt: Date.now(), timeSeconds: 5, timedOut: false,
      retrieved: it.words.map(() => good(i)), clientId: 'c' + Math.random()});
  });
  if (finish) d.off.act('finishSession', {sessionId: s.sessionId, Incomplete: false});
  return s;
}

test('a deck made and practised offline reaches the server once, and matches', async () => {
  const e = setup(), d = e.device();
  assert(await d.off.sync());
  d.up = false;
  d.off.act('saveTopic', {name: 'Money'});
  d.off.act('saveDeck', {name: 'Income', topicId: d.off.view().topics[0].TopicID});
  const deckId = d.off.view().decks[0].DeckID;
  ['a', 'b'].forEach(f => d.off.act('saveCard', {id: '', deckId, front: f, back: 'x\ny', note: ''}));
  d.off.act('openDeck', {deckId});
  for (const day of ['2026-01-02', '2026-01-03', '2026-01-04', '2026-01-05']) { e.net.day = day; practise(e, d, deckId); }
  assert.match(outcome(() => practise(e, d, deckId)), /already practised/);
  assert.equal(d.off.view().decks[0].stage, 'mastered');
  d.up = true;
  assert(await d.off.sync());
  assert.equal(d.off.pending(), 0);
  assert.deepEqual(shape(d.off.view()), shape(serverView(e, d)));
  assert.equal(d.off.view().decks[0].DeckID, deckId, 'screens keep the same ids after a sync');
});

test('keeps the last 10 sessions on the phone, and all unsynced ones', async () => {
  const e = setup(), d = e.device();
  await d.off.sync();
  d.off.act('saveDeck', {name: 'D', topicId: ''});
  const deckId = d.off.view().decks[0].DeckID;
  d.off.act('saveCard', {deckId, front: 'a', back: 'x', note: ''}); d.off.act('openDeck', {deckId});
  for (let i = 1; i <= 14; i++) { e.net.day = '2026-02-' + String(i).padStart(2, '0'); practise(e, d, deckId, () => false); }
  while (d.off.pending()) await d.off.sync();
  await d.off.sync();
  assert.equal(d.off.view().sessions.length, 14, 'full history while connected');
  d.up = false; d.off.open('ana'); /* reopened offline */
  let v = d.off.view();
  assert.deepEqual([v.sessions.length, v.trimmed, v.sessions.map(s => s.LocalDate).sort()[0]], [10, true, '2026-02-05']);
  for (let i = 1; i <= 12; i++) { e.net.day = '2026-03-' + String(i).padStart(2, '0'); practise(e, d, deckId, () => false); }
  assert.equal(d.off.view().sessions.length, 22);
  d.up = true; await d.off.sync();
  assert.equal(d.off.view().sessions.length, 26);
});

test('practice on two devices the same day: the first to sync counts, the other is reported', async () => {
  const e = setup(), a = e.device();
  await a.off.sync();
  a.off.act('saveDeck', {name: 'D', topicId: ''});
  const deckA = a.off.view().decks[0].DeckID;
  a.off.act('saveCard', {deckId: deckA, front: 'a', back: 'x', note: ''}); a.off.act('openDeck', {deckId: deckA});
  await a.off.sync(); await a.off.sync();
  const b = e.device(); await b.off.sync();
  a.up = false; b.up = false;
  practise(e, a, deckA); practise(e, b, b.off.view().decks[0].DeckID);
  a.up = true; await a.off.sync();
  b.up = true; await b.off.sync();
  const r = b.off.takeRejected();
  assert.equal(r.length, 1); assert.match(r[0].why, /another device/);
  assert.equal(b.off.pending(), 0);
  assert.deepEqual(shape(b.off.view()), shape(serverView(e, b)));
  assert.equal(serverView(e, b).attempts.length, 1);
});

test('expired sign-in keeps the work, and a temporary server fault never drops it', async () => {
  const e = setup(), d = e.device();
  await d.off.sync();
  d.up = false; d.off.act('saveTopic', {name: 'T'}); d.up = true;
  e.net.mode = () => 'busy';
  for (let i = 0; i < 20; i++) await d.off.sync();
  assert.equal(d.off.pending(), 1);
  e.net.mode = () => 'ok';
  e.srv.must({action: 'logout', token: d.token});
  await d.off.sync();
  assert.match(d.auth, /expired/); assert.equal(d.off.pending(), 1);
});

test('a session cut off by closing the app is closed as stopped early', async () => {
  const e = setup(), d = e.device();
  await d.off.sync();
  d.off.act('saveDeck', {name: 'D', topicId: ''});
  const deckId = d.off.view().decks[0].DeckID;
  d.off.act('saveCard', {deckId, front: 'a', back: 'x', note: ''}); d.off.act('openDeck', {deckId});
  d.hold = true; practise(e, d, deckId, () => true, false);
  await d.off.sync(); assert(d.off.pending() > 0, 'nothing is sent during a session');
  d.hold = false; d.off.open('ana'); d.off.closeInterrupted();
  while (d.off.pending()) await d.off.sync();
  assert.equal(serverView(e, d).sessions[0].Status, 'Incomplete');
});

test('random use on a bad connection always ends the same on phone and server', async () => {
  for (let seed = 1; seed <= 150; seed++) {
    let x = seed * 7919; const rnd = () => (x = (x * 1103515245 + 12345) % 2147483648) / 2147483648;
    const pick = a => a[Math.floor(rnd() * a.length)];
    const e = setup(), d = e.device();
    await d.off.sync();
    e.net.mode = () => { const r = rnd(); return r < .12 ? 'down' : r < .24 ? 'lost' : r < .28 ? 'busy' : 'ok'; };
    let day = 1, n = 0;
    for (let i = 0; i < 90; i++) {
      const v = d.off.view(), deck = pick(v.decks) || {}, card = pick(v.cards) || {}, r = rnd();
      outcome(() => {
        if (r < .06) d.off.act('saveTopic', {name: 'T' + n++});
        else if (r < .16) d.off.act('saveDeck', {name: 'D' + n++, topicId: (pick(v.topics) || {}).TopicID || ''});
        else if (r < .42) d.off.act('saveCard', {deckId: deck.DeckID, front: 'F' + n++, back: rnd() < .5 ? 'x\ny' : 'x', note: ''});
        else if (r < .47) d.off.act('saveCard', {id: card.CardID, deckId: card.DeckID, front: 'E' + n++, back: 'p\nq\nr', note: 'n'});
        else if (r < .50) d.off.act('deleteCard', {cardId: card.CardID});
        else if (r < .53) d.off.act('deleteDeck', {deckId: deck.DeckID});
        else if (r < .58) d.off.act('moveCard', {cardId: card.CardID, deckId: deck.DeckID});
        else if (r < .68) d.off.act('openDeck', {deckId: deck.DeckID});
        else if (r < .92) practise(e, d, deck.DeckID, () => rnd() < .85);
        else e.net.day = '2026-04-' + String(++day).padStart(2, '0');
      });
      if (rnd() < .3) await d.off.sync();
      if (rnd() < .05) d.up = !d.up;
      if (rnd() < .05) d.off.open('ana'); /* app closed and reopened */
    }
    d.up = true;
    for (let i = 0; i < 400 && !(await d.off.sync() && !d.off.pending()); i++);
    e.net.mode = () => 'ok';
    const before = shape(d.off.view()); assert(await d.off.sync());
    const srv = shape(serverView(e, d));
    assert.deepEqual(shape(d.off.view()), srv, 'seed ' + seed);
    assert.deepEqual(before.cards, srv.cards, 'levels, seed ' + seed);
    assert.deepEqual(d.off.takeRejected(), [], 'nothing refused, seed ' + seed);
  }
});
