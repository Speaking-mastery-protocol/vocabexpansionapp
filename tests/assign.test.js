/* node --test tests/assign.test.js   Assigning library decks and the Gemini suggestions, against the real Code.gs. */
const test = require('node:test'), assert = require('node:assert');
const {createServer} = require('./fake-server.js');

const fakeDeck = (n, cards = 13) => ({topic: 'Topic ' + (n % 2), name: 'Deck ' + n,
  cards: Array.from({length: cards}, (_, i) => ({front: `What is the definition of W${n}x${i}?`, blocks: ['1. One', 'two words']}))});

function setup(opts) {
  const srv = createServer(opts), as = (token, action, p) => srv.must({action, token, ...p});
  const boss = srv.must({action: 'login', role: 'admin', username: 'boss', password: 'secret'}).token;
  const admin = (a, p) => as(boss, a, p);
  const learner = name => {
    admin('adminCreateLearner', {username: name, password: '12345'});
    const t = srv.must({action: 'login', role: 'learner', username: name, password: '12345'}).token;
    const f = (a, p) => as(t, a, p);
    f.id = admin('adminListLearners').find(u => u.Username === name).UserID;
    f.decks = () => f('getData').decks.map(d => d.Name).sort();
    return f;
  };
  const deck = (name, n = 2) => {
    if (!admin('libData').topics.length) admin('libSaveTopic', {name: 'Money words'});
    admin('libSaveDeck', {name, topicId: admin('libData').topics[0].TopicID});
    const id = admin('libData').decks.find(d => d.Name === name).DeckID;
    for (let i = 0; i < n; i++) admin('libSaveCard', {deckId: id, front: name + i, back: 'a\nb'});
    return id;
  };
  /* Takes a learner's deck to Level 3 directly in the Sheet */
  const master = (f, name) => srv.run(`(() => { const d = rows('Decks').find(x => x.UserID === '${f.id}' && x.Name === '${name}');
    rows('Cards').filter(c => c.DeckID === d.DeckID).forEach(c => { c.Level = 3; updateRow('Cards', c); }); })()`);
  return {srv, admin, learner, deck, master};
}

test('a deck is copied to each learner, with its topic, cards and answer boxes, and can be practised', () => {
  const {admin, learner, deck} = setup(), ana = learner('ana'), ben = learner('ben'), id = deck('Income');
  admin('asgSaveDeck', {deckId: id, userIds: [ana.id, ben.id], mode: 'add'});
  const d = ana('getData');
  assert.deepEqual([d.decks.length, d.decks[0].open, d.cards.length, d.topics[0].Name], [1, true, 2, 'Money words']);
  const s = ana('startSession', {deckId: d.decks[0].DeckID, localDate: '2026-01-01'});
  assert.equal(s.items[0].words.length, 2);
  ana('saveAttempt', {sessionId: s.sessionId, cardId: s.items[0].cardId, retrieved: [true, true], timeSeconds: 3, clientId: 'x'});
  assert.equal(ben('getData').attempts.length, 0);
  assert.throws(() => ana('deleteDeck', {deckId: d.decks[0].DeckID}), /assigned to you/);
  /* Library edits and new cards reach the copies */
  const card = admin('libData').cards[0];
  admin('libSaveCard', {id: card.CardID, front: 'Changed', back: 'c'});
  admin('libSaveCard', {deckId: id, front: 'Third', back: 'd'});
  assert.deepEqual(ben('getData').cards.map(c => c.Front).sort(), ['Changed', 'Income1', 'Third']);
});

test('unassigning hides the deck, keeps its history, and assigning again brings the progress back', () => {
  const {admin, learner, deck} = setup(), ana = learner('ana'), id = deck('Income');
  admin('asgSaveDeck', {deckId: id, userIds: [ana.id], mode: 'add'});
  const copy = ana('getData').decks[0].DeckID;
  const s = ana('startSession', {deckId: copy, localDate: '2026-01-01'});
  ana('saveAttempt', {sessionId: s.sessionId, cardId: s.items[0].cardId, retrieved: [true, true], timeSeconds: 3, clientId: 'x'});
  admin('asgUnassign', {deckId: copy});
  const d = ana('getData');
  assert.deepEqual([d.decks.length, d.hiddenDecks[0].Name, d.sessions.length, d.cards.length], [0, 'Income', 1, 2]);
  admin('asgSaveDeck', {deckId: id, userIds: [ana.id], mode: 'add'});
  const back = ana('getData');
  assert.equal(back.decks[0].DeckID, copy);
  assert.equal(back.cards.reduce((t, c) => t + Number(c.Attempts), 0), 1);
});

test('3 places: personal decks stay, assigned decks follow in order, and mastering frees a place', () => {
  const {admin, learner, deck, master} = setup(), ana = learner('ana');
  ana('saveDeck', {name: 'Mine'});
  const [a, b, c] = ['A', 'B', 'C'].map(n => deck(n));
  admin('asgSaveLearner', {userId: ana.id, deckIds: [c, a, b], mode: 'add'});
  assert.deepEqual(ana.decks(), ['A', 'C', 'Mine']);
  assert.throws(() => ana('saveDeck', {name: 'More'}), /Focus on mastering/);
  master(ana, 'C');
  assert.deepEqual(ana.decks(), ['A', 'B', 'C', 'Mine']);
  assert.deepEqual(admin('adminLearnerDecks', {userId: ana.id}).map(d => d.name), ['C', 'A', 'B']);
});

test('override hides personal decks until the assigned decks are mastered', () => {
  const {admin, learner, deck, master} = setup(), ana = learner('ana');
  ana('saveDeck', {name: 'Mine'});
  admin('asgSaveLearner', {userId: ana.id, deckIds: [deck('A')], mode: 'override'});
  assert.deepEqual(ana.decks(), ['A']);
  assert.throws(() => ana('saveDeck', {name: 'More'}), /Focus on mastering/);
  assert.equal(admin('getData', {userId: ana.id}).decks.length, 2);
  master(ana, 'A');
  assert.deepEqual(ana.decks(), ['A', 'Mine']);
});

test('the new-learners switch covers learners created later, and can be turned off', () => {
  const {admin, learner, deck} = setup(), id = deck('Income'), ana = learner('ana');
  admin('asgSaveDeck', {deckId: id, userIds: [], mode: 'override', auto: true});
  assert.deepEqual(ana.decks(), []);
  assert.deepEqual(learner('ben').decks(), ['Income']);
  assert.equal(admin('asgDeck', {deckId: id}).auto, 'override');
  admin('asgSaveDeck', {deckId: id, userIds: [], auto: false});
  assert.deepEqual(learner('cleo').decks(), []);
});

test('a card changed for one learner stays changed for that learner only', () => {
  const {admin, learner, deck} = setup(), ana = learner('ana'), ben = learner('ben'), id = deck('Income', 1);
  admin('asgSaveDeck', {deckId: id, userIds: [ana.id, ben.id]});
  admin('asgSaveCopyCard', {cardId: ana('getData').cards[0].CardID, front: 'Hers', back: 'x'});
  admin('libSaveCard', {id: admin('libData').cards[0].CardID, front: 'New', back: 'y'});
  assert.deepEqual([ana('getData').cards[0].Front, ben('getData').cards[0].Front], ['Hers', 'New']);
  admin('asgDeleteCopyCard', {cardId: ana('getData').cards[0].CardID});
  assert.deepEqual([ana('getData').cards.length, ben('getData').cards.length], [0, 1]);
});

test('an existing Sheet without the new columns is upgraded, and empty decks and learners are refused', () => {
  const {srv, admin, learner, deck} = setup(), ana = learner('ana'), id = deck('Income'), none = deck('Empty', 0);
  const before = srv.sheet('Decks').getDataRange().getValues().map(r => r.slice(0, 9)), sh = srv.sheet('Decks');
  while (sh.getLastRow()) sh.deleteRow(1);
  sh.getRange(1, 1, before.length, 9).setValues(before);
  admin('asgSaveDeck', {deckId: id, userIds: [ana.id]});
  assert.deepEqual(ana.decks(), ['Income']);
  assert.throws(() => admin('asgSaveDeck', {deckId: none, userIds: [ana.id]}), /no cards yet/);
  assert.throws(() => ana('asgSaveDeck', {deckId: id, userIds: []}), /Admins only/);
});

test('suggestions: decks of exactly 10 cards, a queue of 10, then accept, reject and edit', () => {
  let n = 0; const prompts = [];
  const {srv, admin} = setup({gemini: p => { prompts.push(p); n += 2; return [200, {decks: [fakeDeck(n), fakeDeck(n + 1)]}]; }});
  admin('sugSetEnabled', {enabled: true}); admin('sugSetEnabled', {enabled: true});
  assert.equal(srv.triggers.length, 1);
  assert.equal(admin('sugRunNow', {theme: 'Negotiation'}).added, 2);
  assert.match(prompts[0], /Negotiation/); assert.match(prompts[0], /definition of Expense/);
  srv.run('suggestTrigger()');
  const list = admin('sugList');
  assert.equal(list.length, 10);
  assert.ok(list.every(x => x.draft.cards.length === 10));
  assert.equal(admin('sugRunNow').added, 0);
  admin('sugUpdate', {id: list[0].id, draft: {...list[0].draft, name: 'Renamed'}});
  admin('sugAccept', {id: list[0].id}); admin('sugAccept', {id: list[2].id}); admin('sugReject', {id: list[1].id});
  const lib = admin('libData');
  assert.deepEqual(lib.decks.map(d => [d.Name, d.count]), [['Renamed', 10], ['Deck 4', 10]]);
  assert.equal(lib.topics.length, 1);
  assert.equal(admin('sugList').length, 7);
});

test('suggestions: short, repeated or rejected decks are dropped, a retired model falls back, errors are readable', () => {
  let answer = [200, {decks: [fakeDeck(1, 9), fakeDeck(2)]}]; const urls = [];
  const {admin} = setup({gemini: (p, url) => { urls.push(url); return url.includes('3.5') ? [404, {}] : answer; }});
  assert.equal(admin('sugRunNow').added, 1);
  assert.equal(urls.length, 2);
  assert.equal(admin('sugRunNow').added, 0);
  admin('sugReject', {id: admin('sugList')[0].id});
  assert.equal(admin('sugRunNow').added, 0);
  answer = [429, {}];
  assert.throws(() => admin('sugRunNow'), /limit is used up/);
});

test('suggestions: wrapped answers are read, one broken answer is retried, and a refused schema is dropped', () => {
  const quiet = console.log; console.log = () => {};
  try {
    const json = JSON.stringify({decks: [fakeDeck(1)]}), list = JSON.stringify([fakeDeck(2)]);
    const answers = ['Here are your decks:\n```json\n' + json + '\n```\nEnjoy!', '```json\n' + list + '\n```', json.slice(0, 200), {decks: [fakeDeck(3)]}, '{"decks": [', 'sorry'];
    let calls = 0, refuse = false;
    const {admin} = setup({gemini: (p, url, config) => {
      if (refuse && config.responseJsonSchema) return [400, {}];
      calls++; return [200, refuse ? {decks: [fakeDeck(4)]} : answers.shift()];
    }});
    assert.equal(admin('sugRunNow').added, 1);
    assert.equal(admin('sugRunNow').added, 1);
    assert.equal(admin('sugRunNow').added, 1);
    assert.equal(calls, 4);
    assert.throws(() => admin('sugRunNow'), /unreadable answer twice/);
    refuse = true;
    assert.equal(admin('sugRunNow').added, 1);
  } finally { console.log = quiet; }
});
