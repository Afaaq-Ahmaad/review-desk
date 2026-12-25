/**
 * How many keys and how much time a document takes, measured by a script and not by a person.
 *
 *   pnpm measure:speed      (needs a build; writes results/speed.json)
 *
 * The script knows the true values. For every value the desk stops at it does what a person
 * would do: Enter when the value is right, a digit when a reader has it, typing otherwise. To be
 * comparable with a person it waits as long as the Keystroke-Level Model says that people need
 * (Card, Moran and Newell, 1980): 1.35 seconds to make up one's mind before each decision, and
 * 0.28 seconds for each key. The waiting is real, so the time is wall-clock time in a browser.
 */
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { arch, cpus, platform } from 'node:os';
import { chromium, type Page } from '@playwright/test';
import { fieldsOf, isInDoubt, sameMeaning } from '../src/core/fields';
import type { Extraction } from '../src/core/extraction';
import { openPostgres } from '../src/server/database';
import { migrate } from '../src/server/migrate';
import { addQueue, readTruth, type Truth } from './demo-data';

const DECIDE_MS = 1350;
const KEY_MS = 280;
const PORT = 4322;
const ADDRESS = `http://localhost:${PORT}`;
const APPROVE = 'approve';

interface Measured {
  doc_id: string;
  values_in_doubt: number;
  decisions: number;
  keystrokes: number;
  seconds: number;
  /** From the key that approves to the next document on the screen. */
  next_document_ms: number;
}

const databaseUrl = process.env['TEST_DATABASE_URL'];
if (!databaseUrl) throw new Error('Run this with `pnpm measure:speed`, which provides a Postgres.');

const database = openPostgres(databaseUrl);
await migrate(database);
await database.script(
  `alter table events disable trigger events_append_only;
   truncate corrections, events, documents, images, reviewers;
   alter table events enable trigger events_append_only;`,
);
await addQueue(database);
const truth: Truth = await readTruth();

const server = spawn(
  process.execPath,
  ['node_modules/next/dist/bin/next', 'start', '-H', 'localhost', '-p', String(PORT)],
  { env: { ...process.env, DATABASE_URL: databaseUrl }, stdio: 'ignore' },
);

async function serverIsUp(): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const isUp = await fetch(`${ADDRESS}/api/queue`).then((response) => response.ok, () => false);
    if (isUp) return;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error('The server did not start.');
}

const heading = (page: Page): Promise<string> => page.locator('h1').innerText();

/** The value the desk has stopped at, or the approve button. */
async function stop(page: Page): Promise<string> {
  return page.evaluate(() => {
    const focused = document.activeElement;
    return focused?.getAttribute('data-field') ?? (focused?.id === 'approve-button' ? 'approve' : 'nowhere');
  });
}

async function reviewOne(page: Page, docId: string): Promise<Measured> {
  const [row] = await database.query<{ extraction: Extraction }>(
    'select extraction from documents where doc_id = $1',
    [docId],
  );
  const right = truth[docId];
  if (!row || !right) throw new Error(`There is no truth for ${docId}.`);
  const fields = fieldsOf(row.extraction);
  let keystrokes = 0;
  let decisions = 0;
  let isWarned = false;

  const press = async (key: string): Promise<void> => {
    await page.waitForTimeout(KEY_MS);
    await page.keyboard.press(key);
    keystrokes += 1;
  };
  const decide = async (): Promise<void> => {
    decisions += 1;
    await page.waitForTimeout(DECIDE_MS);
  };

  const startedAt = performance.now();
  for (;;) {
    if (decisions > 60) throw new Error(`${docId} does not come to an end.`);
    const at = await stop(page);
    await decide();
    if (at === APPROVE) {
      await press('Enter');
      const approvedAt = performance.now();
      const outcome = await page.waitForFunction(
        ([before, wasWarned]) => {
          const title = document.querySelector('h1')?.textContent;
          if (title && title !== before) return 'approved';
          const isWarned = document.getElementById('approve-button')?.textContent?.startsWith('Approve anyway');
          return isWarned && !wasWarned ? 'warned' : null;
        },
        [docId, isWarned] as const,
        { polling: 'raf' },
      );
      if ((await outcome.jsonValue()) === 'warned') {
        isWarned = true;
        continue;
      }
      const now = performance.now();
      return {
        doc_id: docId,
        values_in_doubt: fields.filter(isInDoubt).length,
        decisions,
        keystrokes,
        seconds: Math.round((now - startedAt) / 10) / 100,
        next_document_ms: Math.round(now - approvedAt),
      };
    }
    const field = fields.find((candidate) => candidate.key === at);
    if (!field) throw new Error(`The focus is on "${at}" in ${docId}.`);
    const wanted = right[at] ?? null;
    if (sameMeaning(field.kind, field.read, wanted)) {
      await press('Enter');
      continue;
    }
    const reader = field.votes.findIndex((vote) => sameMeaning(field.kind, vote.value, wanted));
    if (reader !== -1) await press(String(reader + 1));
    else if (wanted === null) await press('x');
    else {
      await press('e');
      for (const letter of wanted) await press(letter);
      await press('Enter');
    }
  }
}

const middle = (numbers: number[]): number => {
  const sorted = [...numbers].sort((a, b) => a - b);
  const half = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 ? (sorted[half] as number) : ((sorted[half - 1] as number) + (sorted[half] as number)) / 2;
  return Math.round(median * 100) / 100;
};

try {
  await serverIsUp();
  const browser = await chromium.launch(process.env['CI'] ? {} : { channel: 'chrome' });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addCookies([{ name: 'review-desk-reviewer', value: 'script', url: ADDRESS }]);
  const page = await context.newPage();
  let mouseEvents = 0;
  await page.exposeFunction('countMouse', () => (mouseEvents += 1));
  await page.addInitScript(() => {
    addEventListener('pointerdown', () => void (window as unknown as { countMouse(): void }).countMouse());
  });
  await page.goto(ADDRESS);
  await page.locator('#start').waitFor();
  await page.keyboard.press('Enter');
  await page.locator('#approve-button').waitFor();
  await page.waitForLoadState('networkidle');

  const documents: Measured[] = [];
  for (let title = await heading(page); title !== 'Nothing is waiting.'; title = await heading(page)) {
    documents.push(await reviewOne(page, title));
  }
  const wrong = await countWrong();
  await browser.close();

  const seconds = documents.map((one) => one.seconds);
  const result = {
    what: 'A script worked through the sample queue with the keyboard. No person was timed.',
    measured_at: new Date().toISOString(),
    machine: `${cpus().length} cores, ${platform()} ${arch()}, headless Chromium ${browser.version()}`,
    pauses: { decision_ms: DECIDE_MS, key_ms: KEY_MS, source: 'Card, Moran and Newell, 1980' },
    summary: {
      documents: documents.length,
      median_seconds: middle(seconds),
      longest_seconds: Math.max(...seconds),
      under_ten_seconds: seconds.filter((one) => one < 10).length,
      median_keystrokes: middle(documents.map((one) => one.keystrokes)),
      most_keystrokes: Math.max(...documents.map((one) => one.keystrokes)),
      median_next_document_ms: middle(documents.map((one) => one.next_document_ms)),
      mouse_events: mouseEvents,
      wrong_values_after_review: wrong,
    },
    documents,
  };
  writeFileSync('results/speed.json', `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify(result.summary, null, 2));
} finally {
  server.kill('SIGTERM');
  await database.close();
}

/** The speed is worth nothing if the values are wrong afterwards. */
async function countWrong(): Promise<number> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const [open] = await database.query<{ count: number }>(
      `select count(*)::int as count from documents where state = 'waiting'`,
    );
    if (open?.count === 0) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const rows = await database.query<{ doc_id: string; field: string; after_value: string | null }>(
    'select doc_id, field, after_value from corrections where withdrawn_at is null',
  );
  return rows.filter((row) => {
    const isText = row.field.endsWith('.name');
    return !isText && !sameMeaning('money', row.after_value, truth[row.doc_id]?.[row.field] ?? null);
  }).length;
}

