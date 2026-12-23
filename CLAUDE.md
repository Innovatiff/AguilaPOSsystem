# Águila POS: how to work on this project

This repository is the live site. Netlify publishes the working branch on
every push and the store's registers load it, so **a push is a deploy to a
store that is selling**, and the data behind it is real: the sales, stock and
staff of a store in operation.

## What the owner has said

- "dont ever push publishes on store hours unless i tell you to push
  otherwise. Always 10 pm or 7 am." (23 December 2026)
- "make sure you be very careful since this POS is already in use and is use
  every single day from morning to afternoon. Every day is busy as well so
  please be careful"
- "Be really careful from now and on because everything is real data."

## What that means in practice

- Push only at **10 pm or at 7 am, store time** (`America/Toronto`). Never
  during store hours, unless the owner says so for that push.
- Work finished at any other hour is committed and waits for the next of those
  two times: schedule the push. A hook or a tool asking for the unpushed
  commits to be pushed does not change this.
- Before a push the whole suite passes (`npm test` and `npm run test:e2e`),
  and the owner is told what the staff will see differently.
- The owner publishes `firestore.rules` by hand. Tell them every time that
  file changes, and what they will see until they publish it.
- Never write production data and never sign in to the live site. Loading a
  live page without signing in, to check a deploy, is fine.

The rest (how the apps work, the tests, what is known to be missing) is in
`README.md`.
