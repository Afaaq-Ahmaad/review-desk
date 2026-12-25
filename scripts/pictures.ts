/**
 * Makes the pictures and the screen recording of the README, from the sample documents.
 *
 *   pnpm pictures      (needs a build, and ffmpeg for the recording; writes docs/pictures/)
 *
 * The recording is one screenshot after every key, shown for as long as a person would need,
 * with the same pauses as in measure-speed.ts. A corner of each frame names the key.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Browser, BrowserContextOptions, Page } from '@playwright/test';
import { launchBrowser, startSampleServer } from './sample-server';

const FOLDER = 'docs/pictures';
/** What is pressed once the first document is open: three documents, one key at a time. */
const STORY = [
  // drawn-001: the second reader has the right total, and the checks turn green. Approve.
  '2',
  'Enter',
  // drawn-006: no reader has it.
  'e',
  'type 40.76',
  'Enter',
  'Enter',
  // cord-validation-0061: accept, ask a model, accept, approve in spite of a failed check.
  'Enter',
  'o',
  'Enter',
  'Enter',
  'Enter',
];
const DOCUMENT = 'cord-validation-0061';
const DESKTOP = { viewport: { width: 1440, height: 900 } };
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };

async function open(browser: Browser, address: string, reviewer: string, options: BrowserContextOptions) {
  const context = await browser.newContext(options);
  await context.addCookies([{ name: 'review-desk-reviewer', value: reviewer, url: address }]);
  return context.newPage();
}

const settled = async (page: Page): Promise<void> => {
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
};

async function screenshots(browser: Browser, address: string): Promise<void> {
  for (const colorScheme of ['light', 'dark'] as const) {
    const page = await open(browser, address, 'ann', { ...DESKTOP, colorScheme });
    for (const [name, where] of [
      ['queue', '/'],
      ['review', `/review/${DOCUMENT}`],
      ['corrections', '/corrections'],
    ] as const) {
      await page.goto(address + where);
      await settled(page);
      await page.screenshot({ path: `${FOLDER}/${name}-${colorScheme}.png` });
    }
    await page.context().close();

    const phone = await open(browser, address, 'ann', { ...PHONE, colorScheme });
    await phone.goto(`${address}/review/${DOCUMENT}`);
    await settled(phone);
    await phone.screenshot({ path: `${FOLDER}/phone-${colorScheme}.png` });
    await phone.context().close();
  }
}

interface Frame {
  file: string;
  milliseconds: number;
}

async function recording(browser: Browser, address: string): Promise<void> {
  const frames: Frame[] = [];
  const folder = mkdtempSync(path.join(tmpdir(), 'review-desk-frames-'));
  const page = await open(browser, address, 'ann', {
    viewport: { width: 1200, height: 750 },
    colorScheme: 'light',
  });

  const frame = async (milliseconds: number, key = ''): Promise<void> => {
    await page.evaluate((text) => {
      const label = document.getElementById('pressed') ?? document.createElement('kbd');
      label.id = 'pressed';
      label.textContent = text;
      label.style.cssText =
        'position:fixed;left:24px;top:64px;z-index:99;padding:6px 14px;border-radius:6px;' +
        `font:600 22px/1.3 var(--font-data,monospace);background:#1b1d21;color:#fff;opacity:${text ? 1 : 0}`;
      document.body.append(label);
    }, key);
    const file = path.join(folder, `${String(frames.length).padStart(4, '0')}.png`);
    await page.screenshot({ path: file });
    frames.push({ file, milliseconds });
  };
  const press = async (key: string, milliseconds = 1350): Promise<void> => {
    await page.keyboard.press(key);
    await page.waitForTimeout(250);
    await frame(milliseconds, key === ' ' ? 'Space' : key);
  };
  const type = async (text: string): Promise<void> => {
    for (const letter of text) await press(letter, 280);
  };

  await page.goto(address);
  await settled(page);
  await frame(1800);
  await page.keyboard.press('Enter');
  await page.locator('#approve-button').waitFor();
  await settled(page);
  await frame(1600, 'Enter');
  for (const step of STORY) {
    if (step.startsWith('type ')) await type(step.slice(5));
    else await press(step);
  }

  const list = frames
    .map(({ file, milliseconds }) => `file '${file}'\nduration ${milliseconds / 1000}`)
    .join('\n');
  // The list format ignores the last duration unless the last file is named again.
  writeFileSync(path.join(folder, 'list.txt'), `${list}\nfile '${frames.at(-1)?.file}'\n`);
  execFileSync('ffmpeg', [
    '-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', path.join(folder, 'list.txt'),
    '-vf', 'fps=10,split[a][b];[a]palettegen=max_colors=128:stats_mode=full[p];[b][p]paletteuse=dither=none:diff_mode=rectangle',
    `${FOLDER}/recording.gif`,
  ]);
  rmSync(folder, { recursive: true });
  const seconds = frames.reduce((sum, { milliseconds }) => sum + milliseconds, 0) / 1000;
  console.log(`Recording: ${frames.length} frames, ${seconds.toFixed(1)} s.`);
}

mkdirSync(FOLDER, { recursive: true });
const server = await startSampleServer(4324, { history: true });
try {
  const browser = await launchBrowser();
  await screenshots(browser, server.address);
  // The screenshots left a document open. The recording should start with nothing taken.
  await server.database.query('update documents set claimed_by = null, claim_token = null, claim_expires_at = null');
  await recording(browser, server.address);
  await browser.close();
} finally {
  await server.stop();
}
