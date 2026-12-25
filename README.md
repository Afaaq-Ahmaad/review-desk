# review-desk

The screen where a person corrects what a document-reading system was unsure about, and where every
correction becomes a test case.

![Three receipts reviewed with the keyboard: a value picked from a reader, a value typed, and a second opinion from a model](docs/pictures/recording.gif)

| | |
|---|---|
| Time for a document, keyboard only, **by a script** with human pauses | median 5.1 s, longest 8.4 s |
| Documents under ten seconds | 9 of 9 |
| Keys for a document | median 4, most 10 |

| Where three readers disagreed | their vote is right | the model's second opinion is right |
|---|---|---|
| Real receipts, clear photographs | 21 of 26 | 26 of 26 |
| The same receipts, damaged on purpose | 115 of 141 | 132 of 141 |

No person was timed. [What the numbers mean, and what they do not](#how-it-was-measured).

```
pnpm install && pnpm demo
```

Then open http://localhost:4320 and press Enter. It needs Node 22 and pnpm. It does not need Docker,
an account, a key or a Postgres: the demo brings its own database and sample receipts.

## What it does

Several programs read the same receipt. Where they agree and the sums work, nobody has to look.
Everything else comes here. The sample readings are from
[receipt-quorum](https://github.com/Afaaq-Ahmaad/receipt-quorum), the other half of this project, but any system that writes [the same format](docs/extraction-v1.md) will do.

- **Queue.** The document where a mistake costs most is first, and each one says why it was sent:
  "Total 22.75, 22.25 or 27.25", "Subtotal and tax make 22.25, but the total says 22.75".
- **Review.** The picture is on the left, with the place of the current value marked. The values are
  on the right, with one column for each reader. The desk goes only to the values that need a
  decision. The sums are worked out again while you type.
- **Keyboard.** `Enter` accepts, `1` `2` `3` take what that reader said, `E` types, `X` says it is
  not on the document, `U` undoes, `A` approves and opens the next one. `?` shows all of them.
- **Two people** never get the same document. A refresh or a lost connection loses nothing, not even
  half a word. Every change is kept with who, when, before and after. An approval can be undone.
- **Second opinion.** `O` asks a model to read one value from the picture. It is not told what the
  readers said. Its answer is a suggestion beside the value. It never fills in anything by itself.
- **Corrections** go back as [JSON Lines](docs/extraction-v1.md), one test case per line. A page
  shows which fields and which reader are wrong most often, and how that changes from day to day.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/pictures/review-dark.png">
  <img alt="The review screen: a receipt with the total marked, and the values of three readers beside it" src="docs/pictures/review-light.png">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/pictures/queue-dark.png">
  <img alt="The queue: each waiting receipt with the piece of the picture in question and the reason" src="docs/pictures/queue-light.png">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/pictures/corrections-dark.png">
  <img alt="The corrections page: how often each reader was wrong, field by field, and the rate per day" src="docs/pictures/corrections-light.png">
</picture>

The history on the corrections page comes with the demo. A script made it, and the page says so.

## Use it with your own documents

```
cp .env.example .env.local        # DATABASE_URL, and a key if you want second opinions
pnpm build && pnpm migrate && pnpm start
pnpm documents:import path/to/folder   # JSON files as in docs/extraction-v1.md, with their images
pnpm corrections:export > corrections.jsonl
```

**There is no login.** A reviewer types a name and the server believes it. Before anything real goes
in, it needs at least:

- sign-in, and the reviewer's name taken from the session instead of a cookie
- HTTPS, and a decision on who may import, export and undo other people's approvals
- a decision on how long pictures and history are kept. Nothing is ever deleted now
- a limit on second opinions for each person, if a key is set. There is none

**What leaves the machine.** Nothing, unless you set a key. With a key, pressing `O` sends the whole
picture of that one document to Anthropic. The default model, `claude-opus-5-6`, needs an
organisation with 30-day data retention. `REVIEW_DESK_MODEL` chooses another one.

## How it works

[docs/how-it-works.md](docs/how-it-works.md) explains the design, the decisions and what was
rejected. In short:

- A review is a list of events, and the screen is what you get by replaying them. Undo, history,
  offline work and the export all come from that one list.
- Postgres hands out documents with `for update skip locked` and a lease of five minutes. Each claim
  has a token, so a browser that comes back too late cannot overwrite somebody else's work.
- One OpenTelemetry trace follows a document from the import to the export, over hours and several
  people. `pnpm trace drawn-001` prints it for the demo. `OTEL_EXPORTER_OTLP_ENDPOINT` sends it to
  any backend.

## How it was measured

**Speed** ([results/speed.json](results/speed.json), `pnpm measure:speed`). A script worked through
the nine sample documents in a real browser. It knows the right values. It waits 1.35 s before each
decision and 0.28 s for each key, which are the times of the Keystroke-Level Model (Card, Moran and
Newell, 1980). So this shows that the desk itself does not slow anybody down: 4 keys, no mouse, 20 ms
to the next document. It does not show how long a person needs to read a bad photograph. Measured on
a Linux server with 16 cores and headless Chromium.

**Second opinion** ([results/second-opinion.json](results/second-opinion.json),
`pnpm measure:second-opinion`). The questions are all values that the three readers of receipt-quorum
disagreed on, in the 100 validation receipts of CORD v2: 26 values in the photographs as they are,
and 141 in copies that receipt-quorum had made small, blurred and dark. The model is
`claude-opus-5-6` at low effort. On the damaged copies it was wrong once and said 8 times that it
could not read the value. The vote was right in 3 of those 8. Reasons to be careful:

- On the clear photographs 5 values make the difference, which can happen by chance (sign test,
  p = 0.063). On the damaged copies it is hardly chance (20 values against 3), but values from the
  same receipt are not independent.
- The model is larger than the ones behind the readers. This says that it is worth asking, not that
  asking one value at a time is better than letting it read everything.
- The damage was made by a script. Real bad photographs are bad in other ways.
- CORD is public, so the model may have seen these receipts before.
- The questions were asked through the `claude` command line, with the prompt and schema of the
  application. The prompt was written before and not changed afterwards. The path through the SDK is
  tested against a server that only pretends to be the API.

The answers are stored in this repository. The tests and the demo replay them and never call a model.

**Tests.** `pnpm test` runs without a database. `pnpm test:db` runs against a real Postgres and
against the embedded one. `pnpm test:e2e` drives a browser: the whole journey by keyboard, two
reviewers at once, a dropped connection, a phone, and automated accessibility checks of every page
in light and dark. All of it runs in [CI](.github/workflows/ci.yml), and so does the demo on a clean
clone.

## What it does not do

- One kind of document: receipts, with amounts and a list of items. Other field names work, but only
  as text, without sums.
- One page for each document. No PDF.
- The embedded database of the demo allows one server process. Use a real Postgres for more.
- The automated accessibility checks find missing names and weak contrast. Nobody has tried the desk
  with a screen reader yet.

## Licence

MIT. The ten receipts in `samples/cord` are from CORD v2 (Clova AI, NAVER), under CC BY 4.0, see
[samples/cord/README.md](samples/cord/README.md). The receipts in `samples/drawn` were drawn by a
script. The fonts are Atkinson Hyperlegible Next and Mono, under the SIL Open Font License.
