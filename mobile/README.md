# Vocab phone app (installable, works offline)

A separate copy of the Vocab app. It uses the same accounts and the same Google Sheet as the live app, and needs no change to `apps-script/Code.gs`.
Address once published: https://speaking-mastery-protocol.github.io/vocabexpansionapp/mobile/

## Installing
- **iPhone/iPad:** open the address in Safari, Share, Add to Home Screen. Open the app from the home screen and sign in there.
- **Android:** open the address in Chrome, tap Install.

The first sign-in needs a connection.

## How it works
- All topics, decks and cards, plus the last 10 sessions, are kept on the phone. Unsynced sessions are always kept, even above 10.
- Learner actions are saved on the phone first, then sent in order when the app is open and connected. Nothing is sent in the middle of a session.
- The server applies its own rules on arrival. If it refuses a change (for example, the deck was already practised that day on another device), the learner is told which one.
- Signing out removes the copy on the phone, unless some work has not synced. That work waits for the same learner to sign in again.
- The admin console works here too, but only with a connection.

## Files
- `js/offline.js`: storage, a copy of the learner rules in `Code.gs`, and sync. It does not touch the screens, so it can be reused in the merged app. **If you change levels, streaks or limits in `Code.gs`, change them here too.**
- `js/mobile.js`: sync status, messages and installing.
- `sw.js`: keeps the app's files on the phone. New files must be added to its list. Updates show the second time the app is opened.
- The rest is a copy of the live app's screens. Changes to the live app are not copied here automatically.

Tests: `node --test tests/offline.test.js` (runs against the real `Code.gs` with a simulated Sheet).
