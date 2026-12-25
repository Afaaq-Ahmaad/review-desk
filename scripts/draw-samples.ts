/**
 * Draws the sample receipts in samples/drawn and writes what three pretend readers said about
 * them. No shop, sale or reader here is real. The result is committed, so this only has to run
 * again when the samples should change: `pnpm tsx scripts/draw-samples.ts`.
 *
 * Because the receipts are drawn, the true value and the exact place of every field are known.
 * The scripted reviews and the speed measurement use that: samples/drawn/truth.json.
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromium, type Page } from '@playwright/test';
import { fieldsOf } from '../src/core/fields';
import { extractionSchema } from '../src/core/extraction';
import { normaliseNumber } from '../src/core/money';
import { checksOf, replay, subjectOf } from '../src/core/review';

const OUT = path.resolve('samples/drawn');
const READERS = ['ocr_rules', 'ocr_text', 'vision'] as const;
const FIELD_ORDER = ['subtotal', 'discount', 'service', 'tax', 'total', 'cash', 'change'] as const;
type FieldName = (typeof FIELD_ORDER)[number];

interface Item {
  name: string;
  qty: number;
  price: string;
}

interface Receipt {
  id: string;
  shop: string;
  town: string;
  date: string;
  items: Item[];
  values: Partial<Record<FieldName, string>>;
  /** What each reader said, where it is not simply the truth. Null means it saw nothing. */
  misread: Partial<Record<FieldName, [string | null, string | null, string | null]>>;
  /** Item prices that were read wrong, by row. */
  misreadPrice?: Record<number, string>;
  /** Fields that are hard to see on the picture. */
  smudged?: FieldName[];
  tilt: number;
  look: number;
}

/** A small seeded generator, so that every run draws the same receipts. */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

const SHOPS = [
  { shop: 'QUAYSIDE BAKERY', town: 'Unit 3, The Drawn Pier' },
  { shop: 'NUMBER NINE NOODLES', town: '9 Sketch Street' },
  { shop: 'FIG AND FERN', town: 'Pencil Lane' },
  { shop: 'THE PAPER LANTERN', town: '21 Outline Road' },
  { shop: 'HALF PAST SOUP', town: 'Eraser Corner' },
];
const MENU: [string, number][] = [
  ['Flat White', 380],
  ['Pot of Tea', 320],
  ['Soda Bread', 450],
  ['Miso Ramen', 1290],
  ['Fried Rice', 1150],
  ['Tomato Soup', 720],
  ['Cheese Scone', 360],
  ['Iced Tea', 410],
  ['Dumplings x6', 890],
  ['Carrot Cake', 540],
  ['Orange Juice', 430],
  ['Side Salad', 560],
  ['Toastie', 780],
  ['Sparkling Water', 290],
];

const money = (cents: number): string => {
  const text = (Math.abs(cents) / 100).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return cents < 0 ? `-${text}` : text;
};

interface Bill {
  items: Item[];
  values: Partial<Record<FieldName, string>>;
}

/** Items and the sums below them, all of which work out. */
function makeBill(next: () => number, count: number, extras: FieldName[] = ['tax']): Bill {
  const start = Math.floor(next() * MENU.length);
  let subtotal = 0;
  const items = Array.from({ length: count }, (_, index) => {
    const [name, cents] = MENU[(start + index * 3) % MENU.length] as [string, number];
    const qty = next() < 0.25 ? 2 : 1;
    subtotal += cents * qty;
    return { name, qty, price: money(cents * qty) };
  });
  const values: Bill['values'] = { subtotal: money(subtotal) };
  let total = subtotal;
  const add = (name: FieldName, cents: number): void => {
    if (!extras.includes(name)) return;
    values[name] = money(cents);
    total += cents;
  };
  add('discount', -Math.round(subtotal * 0.1));
  add('service', Math.round(subtotal * 0.05));
  add('tax', Math.round(subtotal * 0.135));
  values.total = money(total);
  if (next() < 0.7) {
    const cash = Math.ceil(total / 1000) * 1000;
    values.cash = money(cash);
    values.change = money(cash - total);
  }
  return { items, values };
}

const LOOKALIKE: Record<string, string> = {
  '0': '6', '1': '7', '2': '7', '3': '8', '4': '9', '5': '6', '6': '5', '7': '1', '8': '3', '9': '4',
};

/** One digit read as another one that looks like it. */
function misreadDigit(value: string, next: () => number): string {
  const places = [...value].flatMap((letter, index) => (/\d/.test(letter) ? [index] : []));
  const place = places[Math.floor(next() * places.length)] ?? 0;
  return value.slice(0, place) + LOOKALIKE[value[place] as string] + value.slice(place + 1);
}

/** The receipts that wait in the demo queue. Each one shows a different kind of problem. */
function waitingReceipts(): Receipt[] {
  const next = random(20261225);
  const bill = (count: number, extras?: FieldName[]): Bill => {
    let made = makeBill(next, count, extras);
    while (!made.values.cash) made = makeBill(next, count, extras);
    return made;
  };
  const make = (
    number: number,
    { items, values }: Bill,
    rest: Pick<Receipt, 'misread'> & Partial<Receipt>,
  ): Receipt => ({
    id: `drawn-${String(number).padStart(3, '0')}`,
    ...(SHOPS[number % SHOPS.length] as (typeof SHOPS)[number]),
    date: `2026-12-${String(10 + number).padStart(2, '0')} 1${number % 10}:2${number % 6}`,
    items,
    values,
    tilt: [-1.1, 0.6, -0.4, 1.3, 0][number % 5] as number,
    look: number,
    ...rest,
  });

  const a = bill(3);
  const b = bill(4);
  const c = bill(5);
  const d = bill(2);
  const e = bill(4);
  const f = bill(3, ['service', 'tax']);
  const g = bill(9, ['discount', 'service', 'tax']);
  const h = bill(3);
  const total = (one: Bill): string => one.values.total as string;
  const change = (one: Bill): string => one.values.change as string;
  const cash = (one: Bill): string => one.values.cash as string;

  return [
    make(1, a, {
      misread: { total: [misreadDigit(total(a), next), total(a), misreadDigit(total(a), next)] },
      smudged: ['total'],
    }),
    make(2, b, {
      misread: {
        total: [total(b), misreadDigit(total(b), next), total(b)],
        change: [null, change(b), change(b)],
      },
    }),
    make(3, c, { misread: {}, misreadPrice: { 2: misreadDigit(c.items[2]?.price as string, next) } }),
    make(4, d, { misread: { tax: [null, null, null] }, smudged: ['tax'] }),
    make(5, e, { misread: { discount: [null, null, '-1.00'], cash: [cash(e), cash(e), null] } }),
    make(6, f, {
      misread: {
        total: [
          misreadDigit(total(f), next),
          total(f).replace('.', ''),
          misreadDigit(total(f).replace(/\d$/, '9'), next),
        ],
      },
      smudged: ['total'],
    }),
    make(7, g, {
      misread: {
        subtotal: [g.values.total ?? null, g.values.subtotal ?? null, g.values.subtotal ?? null],
        service: [g.values.service ?? null, null, g.values.service ?? null],
      },
    }),
    make(8, h, { misread: {} }),
  ];
}

/** Receipts for the made-up history: every reader makes its own kind of mistake now and then. */
function historyReceipts(count: number): Receipt[] {
  const next = random(4320);
  const receipts: Receipt[] = [];
  while (receipts.length < count) {
    const extras: FieldName[] = next() < 0.3 ? ['service', 'tax'] : ['tax'];
    const { items, values } = makeBill(next, 2 + Math.floor(next() * 4), extras);
    const misread: Receipt['misread'] = {};
    for (const name of FIELD_ORDER) {
      const truth = values[name];
      if (!truth) continue;
      // The two text readers work on the same OCR, so now and then they are wrong together, and
      // then the majority is wrong as well.
      const shared = next() < 0.07 ? misreadDigit(truth, next) : null;
      const votes: [string | null, string | null, string | null] = shared
        ? [shared, shared, truth]
        : [
            next() < 0.1 ? misreadDigit(truth, next) : truth,
            next() < 0.08 ? null : truth,
            next() < 0.05 ? misreadDigit(truth, next) : truth,
          ];
      if (votes.some((vote) => vote !== truth)) misread[name] = votes;
    }
    if (Object.keys(misread).length === 0) continue;
    const number = 100 + receipts.length + 1;
    receipts.push({
      id: `drawn-${number}`,
      ...(SHOPS[number % SHOPS.length] as (typeof SHOPS)[number]),
      date: `2026-12-0${1 + (number % 9)} 12:3${number % 10}`,
      items,
      values,
      misread,
      tilt: Math.round((next() - 0.5) * 30) / 10,
      look: number,
    });
  }
  return receipts;
}

const LABELS: Record<FieldName, string> = {
  subtotal: 'SUBTOTAL',
  discount: 'DISCOUNT 10%',
  service: 'SERVICE 5%',
  tax: 'VAT 13.5%',
  total: 'TOTAL EUR',
  cash: 'CASH',
  change: 'CHANGE',
};

function page(receipt: Receipt): string {
  const fonts = ['Menlo', 'Courier New', 'Andale Mono'];
  const font = fonts[receipt.look % fonts.length];
  const desk = ['#8d8478', '#6f7a80', '#9a9084', '#7d7468'][receipt.look % 4];
  const line = (name: FieldName): string => {
    const value = receipt.values[name];
    if (!value) return '';
    const isSmudged = receipt.smudged?.includes(name) ? ' smudged' : '';
    return `<div class="line ${name}"><span>${LABELS[name]}</span><b class="value${isSmudged}" data-field="${name}">${value}</b></div>`;
  };
  return `<!doctype html><meta charset="utf-8"><style>
    * { margin: 0; box-sizing: border-box; }
    body { width: 620px; padding: 34px 48px 40px; background:
      radial-gradient(circle at 20% 10%, rgb(255 255 255 / .18), transparent 60%), ${desk};
      font: 21px/1.5 "${font}", monospace; color: #26262a; }
    .paper { padding: 34px 34px 30px; transform: rotate(${receipt.tilt}deg);
      background: linear-gradient(100deg, #f7f5f0, #fdfcf9 30%, #efece5 72%, #f6f4ef);
      box-shadow: 0 2px 3px rgb(0 0 0 / .3), 0 14px 34px rgb(0 0 0 / .32); }
    h1 { font-size: 26px; text-align: center; letter-spacing: 1px; }
    p { text-align: center; font-size: 17px; }
    hr { border: 0; border-top: 2px dashed #77757a; margin: 14px 0; }
    .line { display: flex; justify-content: space-between; }
    .item span:first-child { width: 34px; } .item span:nth-child(2) { flex: 1; }
    b { font-weight: inherit; }
    .total { font-size: 29px; font-weight: 700; }
    .smudged { position: relative; filter: blur(1.1px); opacity: .62; }
    .foot { font-size: 14px; margin-top: 16px; }
  </style><div class="paper">
    <h1>${receipt.shop}</h1><p>${receipt.town}</p><p>${receipt.date}</p><hr>
    ${receipt.items
      .map((item) => `<div class="line item"><span>${item.qty}</span><span>${item.name}</span><span>${item.price}</span></div>`)
      .join('')}
    <hr>${(['subtotal', 'discount', 'service', 'tax'] as const).map(line).join('')}
    ${line('total')}<hr>${line('cash')}${line('change')}
    <p class="foot">DRAWN SAMPLE. NOT A REAL RECEIPT.</p>
  </div>`;
}

type Boxes = Partial<Record<FieldName, [number, number, number, number]>>;

async function draw(browserPage: Page, receipt: Receipt, folder: string): Promise<Boxes> {
  await browserPage.setContent(page(receipt));
  const body = browserPage.locator('body');
  await body.screenshot({
    path: path.join(OUT, folder, 'images', `${receipt.id}.jpg`),
    type: 'jpeg',
    quality: 72,
  });
  return browserPage.evaluate(() => {
    const frame = document.body.getBoundingClientRect();
    return Object.fromEntries(
      [...document.querySelectorAll<HTMLElement>('[data-field]')].map((element) => {
        const box = element.getBoundingClientRect();
        return [
          element.dataset['field'],
          [
            (box.x - frame.x) / frame.width,
            (box.y - frame.y) / frame.height,
            box.width / frame.width,
            box.height / frame.height,
          ].map((part) => Math.round(part * 10_000) / 10_000),
        ];
      }),
    ) as Boxes;
  });
}

/** What the readers would have written about this receipt, voted on like receipt-quorum does. */
function extractionFor(receipt: Receipt, boxes: Boxes, runId: string, startedAt: string): unknown {
  const reasons: string[] = [];
  const fields = FIELD_ORDER.flatMap((name) => {
    const truth = receipt.values[name] ?? null;
    const values = receipt.misread[name] ?? [truth, truth, truth];
    if (values.every((value) => value === null) && truth === null) return [];

    const meanings = values.map((value) => normaliseNumber(value));
    const support = (index: number): number =>
      meanings.filter((meaning) => meaning === meanings[index]).length;
    const best = [0, 1, 2].reduce((top, index) => (support(index) > support(top) ? index : top), 0);
    const value = values[best] ?? null;
    const agreed = support(best) === 3;
    const status = value === null && agreed ? 'missing' : agreed ? 'agreed' : 'disputed';
    if (status === 'missing') reasons.push(`${name}: no reader found it`);
    if (status === 'disputed') reasons.push(`${name}: ${support(best)} of 3 readers agree`);
    return [
      {
        name,
        value,
        normalised: meanings[best] ?? null,
        status,
        votes: READERS.map((reader, index) => ({
          reader,
          value: values[index] ?? null,
          normalised: meanings[index] ?? null,
        })),
        box: status === 'missing' ? null : (boxes[name] ?? null),
      },
    ];
  });

  const draft = {
    schema_version: 1,
    doc_id: receipt.id,
    image: `images/${receipt.id}.jpg`,
    source: { dataset: 'drawn', split: 'sample', license: 'MIT' },
    fields,
    line_items: receipt.items.map((item, row) => ({
      name: item.name,
      qty: String(item.qty),
      price: receipt.misreadPrice?.[row] ?? item.price,
    })),
    checks: [] as unknown[],
    route: 'human',
    route_reasons: reasons,
    run: { id: runId, started_at: startedAt, cost_usd: 0 },
  };
  const checks = checksOf(replay(subjectOf(extractionSchema.parse(draft)), []));
  draft.checks = checks.map(({ id, ok, words }) => ({ id, ok, detail: words }));
  for (const check of checks) if (!check.ok) reasons.push(`${check.id}: failed`);
  if (reasons.length === 0) draft.route = 'auto';
  return draft;
}

function truthOf(receipt: Receipt, extraction: unknown): Record<string, string | null> {
  const truth: Record<string, string | null> = {};
  for (const field of fieldsOf(extractionSchema.parse(extraction))) {
    if (field.row === null) truth[field.key] = receipt.values[field.key as FieldName] ?? null;
    if (field.part === 'price') truth[field.key] = receipt.items[field.row ?? 0]?.price ?? null;
  }
  return truth;
}

rmSync(OUT, { recursive: true, force: true });
mkdirSync(path.join(OUT, 'queue/images'), { recursive: true });
mkdirSync(path.join(OUT, 'history/images'), { recursive: true });

const browser = await chromium.launch({ channel: 'chrome' });
const browserPage = await browser.newPage({ viewport: { width: 620, height: 900 } });
const truth: Record<string, Record<string, string | null>> = {};
const write = (file: string, content: unknown): void =>
  writeFileSync(path.join(OUT, file), `${JSON.stringify(content, null, 2)}\n`);

async function save(receipts: Receipt[], folder: string, startedAt: string): Promise<void> {
  for (const receipt of receipts) {
    const boxes = await draw(browserPage, receipt, folder);
    const extraction = extractionFor(receipt, boxes, `drawn-${folder}`, startedAt);
    write(`${folder}/${receipt.id}.json`, extraction);
    truth[receipt.id] = truthOf(receipt, extraction);
  }
}
await save(waitingReceipts(), 'queue', '2026-12-25T09:00:00Z');
await save(historyReceipts(28), 'history', '2026-12-01T09:00:00Z');
write('truth.json', truth);
await browser.close();
