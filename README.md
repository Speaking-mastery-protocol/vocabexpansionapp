# vocabexpansionapp

## Assigning decks and suggestions
- **Assignments > Assign decks** gives a library deck to learners. Each learner gets their own copy with separate progress. Unassigning hides the copy and keeps its history.
- A learner sees up to 3 unfinished decks. Assigned decks fill the free places in the order set under Learners > Assigned Decks. "Override" hides personal decks until the assigned ones are mastered. The rules are in `deckPlan()` in `apps-script/Code.gs`.
- **Suggestions** asks Gemini for decks of exactly 10 cards, up to 10 waiting for review. It needs `GEMINI_API_KEY` in the script's Script Properties. `GEMINI_MODEL` is optional.
- New columns are added to the Sheet by themselves the first time a deck is assigned.
- `js/assign.js` and `css/assign.css` are the same files in the main app and in `mobile/`. Copy them when one changes.

After changing `apps-script/Code.gs`, paste it in the Apps Script editor, then Deploy > Manage deployments > Edit > New version.

Tests: `node --test tests/*.test.js`
