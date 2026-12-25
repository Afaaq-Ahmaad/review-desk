# How it works

Written for somebody who has to change this, or who wants to ask why it is the way it is.

## The path of a document

1. `pnpm documents:import` or the import page reads JSON files in the format of [extraction-v1.md](extraction-v1.md)
   and their pictures. Each document is stored in its own transaction, so one bad file does not stop
   the others. A file that is refused says why.
2. Documents with `route: "auto"` are kept and never shown to anybody. The others get a score and
   wait in the queue.
3. A person opens the review screen. The server gives them the document with the highest score that
   nobody else holds.
4. Each decision is an event. The screen shows it at once and sends it in the background.
5. Approving writes one correction for each decision. `pnpm corrections:export` or `/api/export` gives them out
   as JSON Lines.

| Folder | What is in it |
|---|---|
| `src/core` | The rules: numbers, checks, the review as a list of events, the score. No database, no React |
| `src/server` | Postgres, import, claims, export, traces |
| `src/desk` | The review screen. `session.ts` and `outbox.ts` are the logic, without React |
| `src/second-opinion` | The question to the model, and three ways to get an answer |
| `src/queue`, `src/insights`, `src/history`, `src/importing` | The other pages |

## A review is a list of events

There is no table that holds "the current value". There is an `events` table that only grows (a
database trigger refuses updates and deletes), and `replay` in `src/core/review.ts`, a function
from events to what the screen shows. The browser and the server run the same function.

What this gives:

- **Undo** is an event too. It points at the event it takes back. So the record still shows that
  somebody first said 46,500 and then changed their mind.
- **Undo after approval** is one more event, `reopen`. The corrections of that approval are marked as
  withdrawn, and the export leaves them out.
- **History** is the table itself.
- **Offline work** is a list of events that the server does not have yet.

*Rejected: a row for each field that is updated in place, with an audit log beside it.* Then there
are two truths, and the log is the one that nobody looks at until it is wrong.

## Two people, one queue

`claimNext` in `src/server/documents.ts` takes the first free document with
`for update skip locked`. Two requests at the same moment do not wait for each other and do not get
the same row.

A claim is a lease of five minutes that the browser renews every minute. It is a lease because
browsers disappear without saying goodbye. Each claim has a random token, and every write must carry
it. If a laptop sleeps for an hour and somebody else has taken the document since, the old token no
longer fits, the write is refused, and the person is shown what was not saved. Without the token, the
late write would land in the middle of somebody else's review.

*Rejected: locks held by a WebSocket connection.* A tunnel on a train would release a document that
is still on somebody's screen, and the server would need to stay the same process.

*Rejected: letting both people work and merging afterwards.* The point is that nobody does the same
work twice.

## Nothing is lost

The browser writes each event to its own storage first and removes it when the server has confirmed
it (`src/desk/outbox.ts`). Each event has an id made in the browser, and the server ignores an id it
already has. So the rule for a lost answer is simply to send again. Whatever is still waiting when the
review screen is closed is sent from the next page that opens.

Half-typed text is kept in the same storage and comes back after a refresh.

What it does not cover: a browser in private mode that is closed while offline, and a person who
continues on another computer before the first one was online again.

## The checks

`src/core/checks.ts` does the sums on every keystroke: items against the subtotal or total,
subtotal with tax, service and discount against the total, cash minus total against the change. They
are the same formulas as in the system that produced the documents, and a test compares the two on the
ten real receipts.

- Amounts are whole ten-thousandths, not floating point numbers.
- A difference of up to two of the smallest printed unit is accepted, because receipts round.
- A check that lacks a number says nothing. It does not fail.
- A failed check never stops an approval. Receipts can be wrong themselves. But it must have been
  seen: the first `Enter` shows it, and the second approves anyway, and the record says so.

## Which document first

The score is a sum that can be done by hand (`src/core/priority.ts`): each value in doubt counts its
weight (total 5, subtotal 3, tax, service and discount 2, cash and change 1) times one plus the share
of readers who disagree, and each failed check adds 3. *Rejected: a learned ranking.* There is no data
for it, and nobody could say why a document is on top.

## Fast hands

- The desk stops only at values that need a decision. A clean document is one key.
- The next document and its picture are loaded while the person works on this one.
- Approving does not wait for the server. If the server refuses, the document comes back with the
  reason.
- A key that is held down never decides anything. Only the first press counts.
- Single letters can be switched off in the shortcut sheet, for people who dictate or whose
  keyboard sends letters by accident (WCAG 2.1.4).

## The second opinion

`O` sends the picture and one question, for example "Read the total: the final amount to pay". The
model answers with the printed line, the value, and whether it could read every digit.

- **It is not told what the readers said.** A model that has seen "22.75, 22.25 or 27.25" is likely to
  pick one of them. The person can do the comparing.
- **It never fills in a value.** Pressing `O` again takes the answer, and that is a decision of the
  person, recorded with their name.
- **It is judged like a reader.** When the document is approved, the record keeps whether the opinion
  was right, and the corrections page shows it beside the readers.
- **One question, one payment.** The answer is stored with the document. The next person sees it.

Everything goes through the interface `Asker` in `src/second-opinion/asker.ts`:

| | Used by |
|---|---|
| `AnthropicAsker`, the official SDK with your key | the application |
| `RecordedAsker`, stored answers | the demo and the tests |
| `CommandLineAsker`, the `claude` command line | the scripts that made the recordings |

A stored answer belongs to a hash of the whole request: model, effort, prompt, picture and schema.
Change one word of the prompt and a test says that the recordings no longer fit.

If the model declines or answers out of form, the person is told and goes on without it. There is no
second model behind it: the fallback is the person who is sitting there anyway.

## One trace for one document

The import starts an OpenTelemetry trace and stores its `traceparent` with the document. Opening,
saving, asking a model, approving, undoing and exporting become children of that import, even hours
later in another process. The SDK's own span, with its token counts, sits under the second opinion.
(In the demo below the answer is a stored one, so there is no request and it takes no time.)
Prompts and values are not in the traces. Names of reviewers are.

```
$ pnpm trace cord-validation-0061
Trace 399ee0573c3bbaabbf11cc238ebc75cf, 7 spans

  +0.0 s  import document          26.1 ms  import.file=cord-validation-0061.json  import.outcome=queued
 +45.4 s    open document         138.0 ms  review.by=ann  claim.is_new=true
 +47.1 s    save changes           19.8 ms  review.by=ann  review.changes=settle
 +47.9 s    second opinion          0.3 ms  review.by=ann  review.field=change  gen_ai.request.model=claude-opus-5-6
 +48.5 s    save changes            8.4 ms  review.by=ann  review.changes=settle
 +50.0 s    approve document       13.9 ms  review.by=ann  review.changes=approve
 +51.9 s    export corrections     32.0 ms  export.lines=2
```

*Rejected: one trace for each request, joined by an attribute.* That is what most backends would
suggest, and the request traces are still there and linked. But the question people ask is "what
happened to this document", and it should be one click. The cost is a trace that stays open for
hours, which some backends cut off by time.

## The embedded database

`pnpm demo` runs PGlite, which is Postgres compiled to WebAssembly, inside the server process. It is
the same SQL, and the database tests run against both. It has one connection, so `skip locked` has
nothing to skip there. That two people never get the same document is tested against a real Postgres.
*Rejected: SQLite for the demo.* It would be a second set of queries, and the demo would show
something that nobody runs.

## What I would do next

- Sign-in and roles, before any real document.
- A sample of the documents that nobody looks at (`route: "auto"`), sent to a person anyway. Today
  nothing here would notice if all readers were wrong together.
- A time for each document in the record, to measure real people instead of a script.
- Several pages for each document.
