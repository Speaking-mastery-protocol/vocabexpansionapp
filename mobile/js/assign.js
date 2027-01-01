/***** Assignments tab (admin). Phase 1: shared library, topics, decks, cards *****/
const ASG = {lib: null, pick: null, deckId: null, cardMode: 'gallery', wiz: null};
const ASG_MAX = 10; /* matches MAX_CARDS on the server */

const asgToggle = (act, items, cur) => `<div class="asg-switch" role="group">${items.map(([k, l]) =>
  `<button class="${cur === k ? 'primary' : ''}" data-asg="${act}" data-id="${k}" aria-pressed="${cur === k}">${l}</button>`).join('')}</div>`;
const asgDialog = (title, body) => `<div class="rowb" style="flex-wrap:nowrap;align-items:flex-start"><h2>${title}</h2>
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
  if (PANE && PANE.kind === 'deck') return asgDeckPaneView();
  if (ASG.pick) return asgPickView();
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
      ${ASG.lib.decks.length ? '<button class="primary" data-asg="assign">Assign decks</button>' : ''}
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
      ${cards.length ? `<div class="icons"><button class="primary" data-asg="assignThis" data-id="${d.DeckID}">Assign this deck</button>
        ${asgToggle('cardMode', [['gallery', 'Gallery'], ['list', 'List']], ASG.cardMode)}</div>` : ''}</div>`;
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
    default: return asgPaneClick(a, id);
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
  } else if (f.dataset.asgForm === 'copyCard') {
    ldWrite('asgSaveCopyCard', v, 'Card saved');
  }
});
document.addEventListener('input', e => {
  if (e.target.id !== 'asgIn' || !ASG.wiz || ASG.wiz.step !== 2) return;
  ASG.wiz.back = e.target.value;
  const p = document.getElementById('asgPreview');
  if (p) p.innerHTML = asgBlocks(ASG.wiz.back);
});
/***** Giving decks to learners *****/
/* One two-column screen serves both directions:
   kind 'deck'    one deck, choose its learners   (Assignments > Assign decks)
   kind 'learner' one learner, choose their decks, in order   (Learners > Assigned Decks > Assign new deck) */
let PANE = null;
const paneItem = id => PANE.items.find(i => i.id === id) || {id, name: 'Deleted deck', sub: ''};
const paneState = () => JSON.stringify([PANE.kind === 'deck' ? PANE.sel.slice().sort() : PANE.sel, PANE.mode, PANE.auto]);
const paneDirty = () => !!PANE && paneState() !== PANE.saved;
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

function paneOpen(p) { PANE = {left: 'list', right: 'list', auto: false, ...p}; PANE.saved = paneState(); }

function paneList(side, ids) {
  const right = side === 'right', ordered = right && PANE.kind === 'learner', gallery = PANE[side] === 'gallery';
  const row = (id, n) => {
    const i = paneItem(id);
    const btn = (act, label, text, off) => `<button class="asg-mini" data-asg="${act}" data-id="${esc(id)}" aria-label="${label} ${esc(i.name)}" ${off ? 'disabled' : ''}>${text}</button>`;
    return `<div class="${gallery ? 'tile' : 'row-item'} asg-drag" draggable="true" data-pane="${esc(id)}">
      <span style="min-width:0"><strong>${ordered ? n + 1 + '. ' : ''}${esc(i.name)}</strong>${i.sub ? `<span class="muted small block">${esc(i.sub)}</span>` : ''}</span>
      <span class="asg-minis">${ordered ? btn('paneUp', 'Move up', '↑', n === 0) + btn('paneDown', 'Move down', '↓', n === ids.length - 1) : ''}
        ${right ? btn('paneDel', 'Remove', 'Remove') : btn('paneAdd', 'Add', 'Add', i.off)}</span></div>`;
  };
  if (!ids.length) return `<p class="muted small">${right ? 'Drag here, or press Add.' : 'Nothing left to add.'}</p>`;
  return `<div class="${gallery ? 'grid' : 'list'}">${ids.map(row).join('')}</div>`;
}

function paneHtml() {
  const deck = PANE.kind === 'deck', out = PANE.items.filter(i => !PANE.sel.includes(i.id)).map(i => i.id);
  const col = (side, title, ids) => `<section class="panel asg-pane" data-drop="${side}">
      <div class="rowb" style="margin-bottom:12px"><strong class="asg-col-title">${title} (${ids.length})</strong>
        ${asgToggle(side === 'left' ? 'paneLeft' : 'paneRight', [['list', 'List'], ['gallery', 'Gallery']], PANE[side])}</div>
      ${paneList(side, ids)}</section>`;
  const mode = (k, t, sub) => `<label class="asg-opt"><input type="radio" name="asgMode" value="${k}" ${PANE.mode === k ? 'checked' : ''}>
      <span><strong>${t}</strong><span class="muted small block">${sub}</span></span></label>`;
  const sw = (id, on, t, sub) => `<label class="asg-opt"><input type="checkbox" id="${id}" ${on ? 'checked' : ''}>
      <span><strong>${t}</strong><span class="muted small block">${sub}</span></span></label>`;
  return `${deck ? `<div class="panel asg-opts">
      ${sw('asgAll', PANE.auto && !out.length, 'Assign to ALL learners', 'Everyone you have now, and everyone you add later.')}
      ${sw('asgNew', PANE.auto, 'Assign to all NEW learners', 'Every learner you create from now on gets this deck.')}</div>` : ''}
    <div class="asg-panes">
      ${col('left', deck ? 'Learners' : 'Decks', out)}
      ${col('right', deck ? 'Assigned learners' : 'Assigned decks, in order', PANE.sel)}</div>
    <div class="panel asg-opts">
      ${mode('add', "Add to the learner's practice", 'Their own decks stay. Up to 3 unfinished decks show at once, so assigned decks appear as places free up.')}
      ${mode('override', "Override the learner's practice", 'Their own decks are hidden until the assigned decks are mastered, then come back unchanged.')}
      ${deck ? '<p class="muted small" style="margin:0">This choice applies to the learners you add now. Learners who already have the deck keep theirs.</p>' : ''}</div>
    <div class="rowb end"><button class="ghost" data-asg="paneCancel">Cancel</button>
      <button class="primary" data-asg="paneSave">Save & Continue</button></div>`;
}

function paneDraw() {
  if (PANE.kind === 'learner') return ldDraw();
  renderView();
}
function paneMove(id, side, before) {
  if (side === 'right' && paneItem(id).off) return toast('This deck has no cards yet. Add cards before assigning it.');
  const had = PANE.sel.includes(id);
  if (side === 'left' && !had) return;
  PANE.sel = PANE.sel.filter(x => x !== id);
  if (side === 'right') {
    const at = before && before !== id ? PANE.sel.indexOf(before) : -1;
    if (at < 0) PANE.sel.push(id); else PANE.sel.splice(at, 0, id);
  }
  paneDraw();
}
function paneShift(id, by) {
  const a = PANE.sel, i = a.indexOf(id), j = i + by;
  if (i < 0 || j < 0 || j >= a.length) return;
  [a[i], a[j]] = [a[j], a[i]];
  paneDraw();
}
/* Leaves the screen; asks first when there are unsaved changes */
function paneLeave(go) {
  if (!paneDirty()) { PANE = null; return go(); }
  paneLeave.go = go;
  admShowDialog(asgDialog('Discard all changes?', `<div class="rowb end"><button data-act="closeModal">No</button>
    <button class="primary" data-asg="paneDiscard">Yes</button></div>`));
}
async function paneSave() {
  const p = PANE, deck = p.kind === 'deck';
  pill('saving', 'Saving…');
  try {
    const r = deck ? await api('asgSaveDeck', {deckId: p.id, userIds: p.sel, mode: p.mode, auto: p.auto})
      : await api('asgSaveLearner', {userId: p.id, deckIds: p.sel, mode: p.mode});
    pill('saved', 'Saved');
    toast(r.added || r.removed ? `Saved: ${r.added} added, ${r.removed} removed` : 'Saved');
    PANE = null;
    if (deck) { ASG.pick = null; return renderView(); }
    await ldRefresh();
  } catch (err) {
    pill(err.offline ? 'offline' : 'error', err.offline ? 'Offline' : 'Error');
    toast(err.message);
  }
}

/* Assign decks, step 1: choose a deck */
function asgPickView() {
  const p = ASG.pick, lib = ASG.lib;
  const groups = lib.topics.slice().sort(byName).map(t => ({t, ds: lib.decks.filter(d => d.TopicID === t.TopicID).sort(byName)})).filter(g => g.ds.length);
  const on = d => p.deckId === d.DeckID;
  const body = p.view === 'list'
    ? groups.map(g => `<h2 class="section">${esc(g.t.Name)}</h2><div class="list">${g.ds.map(d => `<button class="row-item ${on(d) ? 'asg-on' : ''}" aria-pressed="${on(d)}" data-asg="pickDeck" data-id="${d.DeckID}">
        <strong>${esc(d.Name)}</strong><span class="meta">${plural(d.count, 'card')}</span></button>`).join('')}</div>`).join('')
    : `<div class="admboard">${groups.map(g => `<div class="kcol"><strong class="asg-col-title">${esc(g.t.Name)}</strong>
        ${g.ds.map(d => `<button class="kcard ${on(d) ? 'asg-on' : ''}" aria-pressed="${on(d)}" data-asg="pickDeck" data-id="${d.DeckID}">
          <span class="front-sm" style="font-size:18px;display:block">${esc(d.Name)}</span>
          <span class="muted small block" style="margin-top:4px">${plural(d.count, 'card')}</span></button>`).join('')}</div>`).join('')}</div>`;
  return `<div class="rowb" style="margin-bottom:18px"><button class="ghost" data-asg="pickClose">← Assignments</button></div>
    <p class="eyebrow">Step 1 of 2</p>
    <div class="rowb" style="margin-bottom:18px"><h1 style="margin:0">Select a deck</h1>${asgToggle('pickView', [['gallery', 'Gallery'], ['list', 'List']], p.view)}</div>
    ${groups.length ? body : '<p class="muted">No decks yet. Create one, or accept one in Suggestions.</p>'}
    <div class="rowb end" style="margin-top:18px"><button class="primary" data-asg="pickNext" ${p.deckId ? '' : 'disabled'}>Continue</button></div>`;
}
async function asgOpenDeckPane(deckId) {
  const d = ASG.lib.decks.find(x => x.DeckID === deckId);
  if (!d) return;
  if (!d.count) return toast('This deck has no cards yet. Add cards before assigning it.');
  try {
    const [r] = await Promise.all([api('asgDeck', {deckId}), refreshAdmin()]);
    const items = S.adminList.map(u => ({id: u.UserID, name: u.DisplayName, sub: u.Active ? '' : 'Inactive'}))
      .sort((a, b) => a.name.localeCompare(b.name));
    const known = new Set(items.map(i => i.id));
    paneOpen({kind: 'deck', id: deckId, name: d.Name, items, sel: r.assigned.map(a => a.userId).filter(id => known.has(id)), mode: r.auto || 'add', auto: !!r.auto});
    renderView();
  } catch (err) { toast(err.message); }
}
function asgDeckPaneView() {
  return `<p class="eyebrow">Step 2 of 2 · Choose learners</p><h1 style="margin-bottom:18px">${esc(PANE.name)}</h1>${paneHtml()}`;
}

/***** Assigned Decks in a learner's profile *****/
let LD = {userId: null, list: null, deckId: null, view: 'gallery'};
const LD_STAGE = {stage1: 'Level 1', stage2: 'Level 2', mastered: 'Mastered', empty: 'Empty'};
const ldWhere = d => d.stage === 'mastered' ? 'Mastered' : d.stage === 'empty' ? 'No cards' : `${LD_STAGE[d.stage]} · ${d.visible ? 'Showing now' : 'Next in line'}`;

async function asgLoadLearnerDecks(userId) {
  if (LD.userId !== userId) LD = {userId, list: null, deckId: null, view: LD.view};
  if (PANE && PANE.kind === 'learner' && PANE.id === userId) return ldDraw();
  LD.deckId = null;
  ldDraw();
  await ldRefresh();
}
async function ldRefresh() {
  const id = LD.userId;
  try {
    const list = await api('adminLearnerDecks', {userId: id});
    if (LD.userId === id) LD.list = list;
    ldDraw();
  } catch (err) {
    const host = document.getElementById('asgLD');
    if (host) host.innerHTML = `<p class="muted">${esc(err.message)}</p>`;
  }
}
function ldDraw() {
  const host = document.getElementById('asgLD');
  if (!host) return;
  host.innerHTML = PANE && PANE.kind === 'learner' ? `<h2 style="margin-bottom:14px">Assign decks to ${esc(PANE.name)}</h2>${paneHtml()}`
    : !LD.list ? '<p class="muted">Loading…</p>' : LD.deckId ? ldDeckHtml() : ldListHtml();
}
function ldListHtml() {
  const top = `<div class="rowb" style="margin-bottom:18px"><button class="primary" data-asg="ldAssign">Assign new deck</button>
      ${LD.list.length ? asgToggle('ldView', [['gallery', 'Gallery'], ['list', 'List']], LD.view) : ''}</div>`;
  if (!LD.list.length) return top + '<p class="muted">No assigned decks yet.</p>';
  const icons = d => `<span class="icons"><button class="asg-mini" data-asg="ldOpen" data-id="${d.deckId}">View deck</button>
      <button class="icon danger" data-asg="ldTrash" data-id="${d.deckId}" title="Unassign deck" aria-label="Unassign ${esc(d.name)}">${svg('trash')}</button></span>`;
  const byTopic = {};
  LD.list.forEach((d, i) => (byTopic[d.topic] = byTopic[d.topic] || []).push({...d, n: i + 1}));
  const hidden = LD.list.some(d => d.mode === 'override' && d.stage !== 'mastered' && d.stage !== 'empty');
  return top + (hidden ? '<p class="muted small" style="margin-bottom:14px">Override is on: this learner\'s own decks are hidden until the assigned decks are mastered.</p>' : '')
    + Object.keys(byTopic).sort().map(t => `<h2 class="section">${esc(t)}</h2>${LD.view === 'list'
      ? `<div class="list">${byTopic[t].map(d => `<div class="row-item"><span style="min-width:0"><strong>${d.n}. ${esc(d.name)}</strong>
          <span class="muted small block">${plural(d.count, 'card')} · ${ldWhere(d)}</span></span>${icons(d)}</div>`).join('')}</div>`
      : `<div class="grid">${byTopic[t].map(d => `<div class="tile"><span class="tile-name">${d.n}. ${esc(d.name)}</span>
          <span class="muted small">${plural(d.count, 'card')} · ${ldWhere(d)}</span><div style="margin-top:auto">${icons(d)}</div></div>`).join('')}</div>`}`).join('');
}
function ldDeckHtml() {
  const d = LD.list.find(x => x.deckId === LD.deckId);
  if (!d) { LD.deckId = null; return ldListHtml(); }
  const btn = (act, label, icon, c, cls = '') => `<button class="icon ${cls}" data-asg="${act}" data-id="${c.cardId}" title="${label}" aria-label="${label}">${svg(icon)}</button>`;
  return `<div class="rowb" style="margin-bottom:14px"><button class="ghost" data-asg="ldBack">← Assigned decks</button></div>
    <h2 style="font-size:32px;margin-bottom:4px">${esc(d.name)}</h2>
    <p class="muted small" style="margin-bottom:16px">Changes here affect this learner only. To change a card for everyone, edit it in Assignments.</p>
    <div class="grid">${d.cards.slice().sort((a, b) => a.front.localeCompare(b.front)).map(c => `<div class="tile"><span class="tile-name">${esc(c.front)}</span>
      <span class="muted small">Level ${c.level}</span><div class="icons" style="margin-top:auto">${btn('ldEdit', 'Edit card', 'edit', c)}${btn('ldDelCard', 'Delete card', 'trash', c, 'danger')}${btn('ldProgress', 'View progress', 'chart', c)}</div></div>`).join('')
      || '<p class="muted">No cards.</p>'}</div>`;
}
const ldCard = id => LD.list.flatMap(d => d.cards).find(c => c.cardId === id);
async function ldWrite(action, params, msg) {
  try { await api(action, params); toast(msg); closeModal(); await ldRefresh(); }
  catch (err) { toast(err.message); }
}
async function ldAssign() {
  try {
    const [lib, list] = await Promise.all([api('libData'), api('adminLearnerDecks', {userId: LD.userId})]);
    LD.list = list;
    const topic = id => { const t = lib.topics.find(x => x.TopicID === id); return t ? t.Name : 'No topic'; };
    paneOpen({kind: 'learner', id: LD.userId, name: S.adminTarget.name, sel: list.map(d => d.sourceId), mode: list.some(d => d.mode === 'override') ? 'override' : 'add',
      items: lib.decks.slice().sort(byName).map(d => ({id: d.DeckID, name: d.Name, sub: `${topic(d.TopicID)} · ${plural(d.count, 'card')}`, off: !d.count}))});
    ldDraw();
  } catch (err) { toast(err.message); }
}

async function asgPaneClick(a, id) {
  switch (a) {
    case 'assign': ASG.pick = {deckId: null, view: 'gallery'}; return renderView();
    case 'assignThis': return asgOpenDeckPane(id);
    case 'pickView': ASG.pick.view = id; return renderView();
    case 'pickDeck': ASG.pick.deckId = id; return renderView();
    case 'pickClose': ASG.pick = null; return renderView();
    case 'pickNext': return asgOpenDeckPane(ASG.pick.deckId);
    case 'paneLeft': PANE.left = id; return paneDraw();
    case 'paneRight': PANE.right = id; return paneDraw();
    case 'paneAdd': return paneMove(id, 'right');
    case 'paneDel': return paneMove(id, 'left');
    case 'paneUp': return paneShift(id, -1);
    case 'paneDown': return paneShift(id, 1);
    case 'paneAllYes': PANE.sel = PANE.sel.concat(PANE.items.map(i => i.id).filter(x => !PANE.sel.includes(x))); PANE.auto = true; closeModal(); return paneDraw();
    case 'paneAllNo': closeModal(); return paneDraw();
    case 'paneCancel': { const learner = PANE.kind === 'learner'; return paneLeave(learner ? ldDraw : renderView); }
    case 'paneDiscard': { const go = paneLeave.go; PANE = null; closeModal(); return go(); }
    case 'paneSave': return paneSave();
    case 'ldAssign': return ldAssign();
    case 'ldView': LD.view = id; return ldDraw();
    case 'ldOpen': LD.deckId = id; return ldDraw();
    case 'ldBack': LD.deckId = null; return ldDraw();
    case 'ldTrash': {
      const d = LD.list.find(x => x.deckId === id);
      return admShowDialog(asgDialog(`Are you sure you want to unassign this deck from ${esc(S.adminTarget.name)}?`,
        `<p>${esc(d ? d.name : '')}</p><p class="muted small">Their progress is kept. If you assign the deck again, they continue where they stopped.</p>
         <div class="rowb end" style="margin-top:18px"><button data-act="closeModal">No</button><button class="primary" data-asg="ldTrashYes" data-id="${esc(id)}">Yes</button></div>`));
    }
    case 'ldTrashYes': LD.deckId = null; return ldWrite('asgUnassign', {deckId: id}, 'Deck unassigned');
    case 'ldEdit': {
      const c = ldCard(id);
      return admShowDialog(asgDialog('Edit card for this learner', `<form data-asg-form="copyCard" class="modal-form"><input type="hidden" name="cardId" value="${esc(id)}">
        <label>Question<input name="front" required value="${esc(c.front)}"></label>
        <label>Answer: one box per line<textarea name="back" rows="8" required>${esc(c.back)}</textarea></label>${asgDlgBtns('Save card')}</form>`));
    }
    case 'ldDelCard': if (confirm('Delete this card for this learner? The library card stays.')) return ldWrite('asgDeleteCopyCard', {cardId: id}, 'Card deleted'); return;
    case 'ldProgress': {
      const deckId = LD.deckId;
      try { await load(); } catch (err) { return toast(err.message); }
      admSubReset();
      Object.assign(ADM, {tab: 'progress', pDeck: deckId, pCard: id});
      return renderView();
    }
  }
}
document.addEventListener('change', e => {
  if (!PANE) return;
  if (e.target.name === 'asgMode') PANE.mode = e.target.value;
  if (e.target.id === 'asgNew') { PANE.auto = e.target.checked; paneDraw(); }
  if (e.target.id === 'asgAll') {
    if (!e.target.checked) { PANE.auto = false; return paneDraw(); }
    admShowDialog(asgDialog('Are you sure you want to assign this deck to ALL learners?', `<p class="muted small">New learners you create later get it too. Nothing is saved until you press Save & Continue.</p>
      <div class="rowb end" style="margin-top:18px"><button data-asg="paneAllNo">No</button><button class="primary" data-asg="paneAllYes">Yes</button></div>`));
    e.target.checked = false;
  }
});
/* Drag and drop between the two columns, and within the ordered one */
document.addEventListener('dragstart', e => {
  const it = e.target.closest && e.target.closest('[data-pane]');
  if (it && PANE) { PANE.drag = it.dataset.pane; e.dataTransfer.setData('text/plain', it.dataset.pane); e.dataTransfer.effectAllowed = 'move'; }
});
document.addEventListener('dragover', e => { if (PANE && PANE.drag && e.target.closest('[data-drop]')) e.preventDefault(); });
document.addEventListener('dragend', () => { if (PANE) PANE.drag = null; });
document.addEventListener('drop', e => {
  const zone = PANE && PANE.drag && e.target.closest('[data-drop]');
  if (!zone) return;
  e.preventDefault();
  const over = e.target.closest('[data-pane]'), id = PANE.drag;
  PANE.drag = null;
  paneMove(id, zone.dataset.drop, over && over.dataset.pane);
});
/* Going anywhere else with unsaved changes asks first. Runs before the app's own click handler. */
window.addEventListener('click', e => {
  if (!PANE && !(typeof SUG !== 'undefined' && SUG.edit)) return;
  const t = e.target.closest && e.target.closest('[data-view],[data-adm]');
  if (!t) return;
  if (!PANE) { SUG.edit = null; return; }
  if (!paneDirty()) { PANE = null; return; }
  e.preventDefault(); e.stopPropagation();
  paneLeave(() => t.isConnected ? t.click() : renderView());
}, true);

/***** Suggestions: decks written by Gemini, reviewed here before they reach the library *****/
const SUG = {list: null, status: null, edit: null, busy: false, note: '', theme: ''};
async function sugLoad() {
  try { [SUG.status, SUG.list] = await Promise.all([api('sugStatus'), api('sugList')]); }
  catch (err) { toast(err.message); SUG.status = SUG.status || {failed: err.message}; SUG.list = SUG.list || []; }
  sugDraw();
}
function sugDraw() { if (S.view === 'suggestions' && !SUG.edit) renderView(); }

function sugView() {
  if (!SUG.list) { sugLoad(); return '<h1>Suggestions</h1><p class="muted">Loading…</p>'; }
  if (SUG.edit) return sugEditor();
  const st = SUG.status, n = SUG.list.length, max = st.queueMax || 10, full = n >= max;
  if (st.failed) return `<h1>Suggestions</h1><p class="muted">${esc(st.failed)}</p><button data-sug="reload">Try again</button>`;
  const setup = st.hasKey ? '' : `<div class="panel"><strong>One step left: the Gemini key</strong>
      <p class="muted small" style="margin:6px 0 0">Create a free key at <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">aistudio.google.com/apikey</a>, then add it in Apps Script under Project Settings, Script Properties, with the name GEMINI_API_KEY.</p></div>`;
  return `<div class="rowb" style="margin-bottom:6px"><h1 style="margin:0">Suggestions</h1><span class="muted">${n} of ${max} waiting for review</span></div>
    <p class="muted small" style="margin-bottom:18px">New decks of 10 cards in the style of your library. Nothing reaches the library until you accept it, and nothing reaches learners until you assign it.</p>
    ${setup}
    <div class="panel asg-opts">
      <label>Topic for the next decks (optional)<input id="sugTheme" maxlength="120" value="${esc(SUG.theme)}" placeholder="For example: Negotiation. Leave empty to let it choose." ${SUG.busy ? 'disabled' : ''}></label>
      <div class="rowb"><label class="asg-opt"><input type="checkbox" id="sugDaily" ${st.enabled ? 'checked' : ''} ${st.hasKey ? '' : 'disabled'}>
          <span><strong>Write new decks every day</strong><span class="muted small block">Each morning, until ${max} decks are waiting.</span></span></label>
        ${SUG.busy ? '<button data-sug="stop">Stop</button>' : `<button class="primary" data-sug="run" ${full || !st.hasKey ? 'disabled' : ''}>Create decks now</button>`}</div>
      ${SUG.note || full ? `<p class="small" style="margin:0" role="status">${esc(SUG.note || 'The queue is full. Accept or reject a deck to make room.')}</p>` : ''}
    </div>
    ${n > 1 ? `<div class="rowb end" style="margin-bottom:14px"><button data-sug="acceptAll" ${SUG.busy ? 'disabled' : ''}>Accept all ${n}</button></div>` : ''}
    ${SUG.list.map(({id, draft}) => `<div class="panel">
      <p class="eyebrow">${esc(draft.topic)}</p>
      <div class="rowb"><h2 style="margin:0">${esc(draft.name)}</h2><span class="icons">
        <button data-sug="edit" data-id="${id}">Edit</button><button class="danger" data-sug="reject" data-id="${id}">Reject</button>
        <button class="primary" data-sug="accept" data-id="${id}">Accept</button></span></div>
      <details style="margin-top:12px"><summary>${plural(draft.cards.length, 'card')}</summary>
        ${draft.cards.map(c => `<div style="margin-top:16px"><strong>${esc(c.front)}</strong><div class="asg-blocks">${c.blocks.map(b => `<span class="asg-blk asg-blk-mini">${esc(b)}</span>`).join('')}</div></div>`).join('')}
      </details></div>`).join('') || '<p class="muted">No decks waiting for review.</p>'}`;
}
function sugEditor() {
  const d = SUG.edit.draft;
  return `<div class="rowb" style="margin-bottom:18px"><button class="ghost" data-sug="editCancel">← Suggestions</button></div>
    <form data-sug-form="edit" class="modal-form"><h1 style="margin:0">Edit deck</h1>
      <label>Topic<input name="topic" required maxlength="60" value="${esc(d.topic)}"></label>
      <label>Deck name<input name="name" required maxlength="60" value="${esc(d.name)}"></label>
      ${d.cards.map((c, i) => `<div class="panel" style="margin:0" data-sug-card><div class="rowb"><p class="eyebrow" style="margin:0">Card ${i + 1}</p>
          <button type="button" class="ghost danger" data-sug="dropCard" data-id="${i}" ${d.cards.length === 1 ? 'disabled' : ''}>Remove card</button></div>
        <label>Question<input data-f="front" required value="${esc(c.front)}"></label>
        <label style="margin-top:10px">Answer: one box per line<textarea data-f="back" rows="${Math.max(4, c.blocks.length + 1)}" required>${esc(c.blocks.join('\n'))}</textarea></label></div>`).join('')}
      ${d.cards.length < ASG_MAX ? '<div><button type="button" data-sug="addCard">Add a card</button></div>' : ''}
      <div class="rowb end"><button type="button" class="ghost" data-sug="editCancel">Cancel</button><button class="primary" type="submit">Save deck</button></div></form>`;
}
function sugCapture() {
  const f = document.querySelector('[data-sug-form]');
  if (!f || !SUG.edit) return;
  SUG.edit.draft = {topic: f.elements.topic.value, name: f.elements.name.value,
    cards: [...f.querySelectorAll('[data-sug-card]')].map(x => ({front: x.querySelector('[data-f=front]').value, blocks: parseBlocks(x.querySelector('[data-f=back]').value)}))};
}
/* Each request writes up to 2 decks, so the screen asks again until the queue is full */
async function sugRun() {
  SUG.busy = true; SUG.stop = false;
  let made = 0, misses = 0;
  const startTheme = SUG.theme.trim();
  try {
    for (;;) {
      SUG.note = `Writing decks… ${made ? made + ' ready so far.' : 'This takes a few moments.'}`; sugDraw();
      const r = await api('sugRunNow', {theme: startTheme});
      made += r.added; misses = r.added ? 0 : misses + 1;
      SUG.list = await api('sugList');
      if (SUG.stop || r.pending >= r.queueMax || misses > 1) break;
    }
    SUG.note = made ? `${plural(made, 'new deck')} ready to review.` : 'No usable deck came back this time. Try again, or give a topic.';
  } catch (err) { SUG.note = (made ? `${plural(made, 'new deck')} ready to review, then it stopped: ` : '') + err.message; }
  SUG.busy = false;
  sugDraw();
}
async function sugAct(action, id, msg) {
  try {
    await api(action, {id});
    SUG.list = SUG.list.filter(x => x.id !== id); SUG.note = '';
    if (action === 'sugAccept') ASG.lib = null; /* the board reloads with the new deck */
    if (msg) toast(msg);
    sugDraw();
    return true;
  } catch (err) { toast(err.message); return false; }
}
async function sugClick(t) {
  const id = t.dataset.id;
  switch (t.dataset.sug) {
    case 'reload': SUG.list = SUG.status = null; return renderView();
    case 'run': SUG.theme = document.getElementById('sugTheme').value; return sugRun();
    case 'stop': SUG.stop = true; t.disabled = true; t.textContent = 'Stopping…'; return;
    case 'accept': return sugAct('sugAccept', id, 'Added to your library. Assign it in Assignments.');
    case 'reject': return sugAct('sugReject', id, 'Deck rejected');
    case 'acceptAll': {
      const all = SUG.list.slice(); let n = 0;
      for (const x of all) if (await sugAct('sugAccept', x.id)) n++;
      return n === all.length ? toast(`${plural(n, 'deck')} added to your library`) : undefined;
    }
    case 'edit': { const x = SUG.list.find(k => k.id === id); SUG.edit = {id, draft: JSON.parse(JSON.stringify(x.draft))}; renderView(); return window.scrollTo(0, 0); }
    case 'editCancel': SUG.edit = null; return renderView();
    case 'dropCard': sugCapture(); SUG.edit.draft.cards.splice(Number(id), 1); return renderView();
    case 'addCard': sugCapture(); SUG.edit.draft.cards.push({front: '', blocks: []}); return renderView();
  }
}
document.addEventListener('click', e => { const t = e.target.closest && e.target.closest('[data-sug]'); if (t) sugClick(t); });
document.addEventListener('input', e => { if (e.target.id === 'sugTheme') SUG.theme = e.target.value; });
document.addEventListener('change', async e => {
  if (e.target.id !== 'sugDaily') return;
  const on = e.target.checked;
  try { await api('sugSetEnabled', {enabled: on}); SUG.status.enabled = on; toast(on ? 'Daily decks are on' : 'Daily decks are off'); }
  catch (err) { toast(err.message); }
  sugDraw();
});
document.addEventListener('submit', async e => {
  if (!e.target.dataset || !e.target.dataset.sugForm) return;
  e.preventDefault();
  sugCapture();
  const {id, draft} = SUG.edit;
  try {
    await api('sugUpdate', {id, draft});
    const x = SUG.list.find(k => k.id === id); if (x) x.draft = draft;
    SUG.edit = null; toast('Deck saved'); renderView();
  } catch (err) { toast(err.message); }
});
