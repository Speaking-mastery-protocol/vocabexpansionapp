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
/* Temporary stub until the Suggestions UI is added */
function sugView() { return '<h1>Suggestions</h1><p class="muted">Coming next.</p>'; }
