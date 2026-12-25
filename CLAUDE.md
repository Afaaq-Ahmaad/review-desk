# review-desk

A screen for correcting extracted receipts. Next.js App Router, React, strict TypeScript, Postgres.
Read [docs/how-it-works.md](docs/how-it-works.md) before changing anything in `src/server` or
`src/desk`.

## Commands

- `pnpm demo` runs everything with an embedded database and sample data. `--fresh` starts over.
- `pnpm typecheck`, `pnpm lint`, `pnpm test`: fast, no database.
- `pnpm test:db`, `pnpm test:e2e`: need a Postgres. They start one from the installed programs, or use
  `TEST_DATABASE_URL`, which they will write to. The browser tests need `pnpm build` first.
- `pnpm measure:speed`, `pnpm measure:second-opinion`, `pnpm pictures` write what the README shows.

## Rules

- The state of a review comes from `replay` in `src/core/review.ts` and from nowhere else. A new kind
  of change is a new event.
- `events` only grows. Corrections are withdrawn, never deleted.
- Every write to a document checks the claim token.
- `src/core` knows no React, no database and no clock.
- A model never fills in a value. A person does, with a key.
- After a change to the prompt or the schema in `src/second-opinion/question.ts`, the recordings no
  longer fit: `pnpm record:samples` and `pnpm ask:second-opinions` ask again, through the `claude`
  command line.
- A number in the README comes from `results/`. A test compares them.
- `docs/extraction-v1.md` is shared with receipt-quorum. Do not change its meaning here.
- Every page has to work with the keyboard, in light and dark, and at 390 pixels.
