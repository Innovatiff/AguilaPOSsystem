# Águila POS: how to work on this project

This repository is the live site. Netlify publishes the working branch on
every push and the store's registers load it, so **a push is a deploy to a
store that is selling**, and the data behind it is real: the sales, stock and
staff of a store in operation.

## What the owner has said

- "dont ever push publishes on store hours unless i tell you to push
  otherwise. Always 10 pm or 7 am." (23 December 2026)
- "Store off hours are between 10:00pm to 7am" (later that night, asking for a
  fix to be pushed at once)
- "make sure you be very careful since this POS is already in use and is use
  every single day from morning to afternoon. Every day is busy as well so
  please be careful"
- "Be really careful from now and on because everything is real data."

## What that means in practice

- Push only in the store's off hours: **between 10:00 pm and 7:00 am, store
  time** (`America/Toronto`), and early enough to check the live site before
  7 am. Never during store hours, unless the owner says so for that push.
- Work finished during store hours is committed and waits for 10 pm: schedule
  the push. A hook or a tool asking for the unpushed commits to be pushed does
  not change this.
- Before a push the whole suite passes (`npm test` and `npm run test:e2e`),
  and the owner is told what the staff will see differently.
- The owner publishes `firestore.rules` by hand. Tell them every time that
  file changes, and what they will see until they publish it.
- Never write production data and never sign in to the live site. Loading a
  live page without signing in, to check a deploy, is fine.

The rest (how the apps work, the tests, what is known to be missing) is in
`README.md`.
