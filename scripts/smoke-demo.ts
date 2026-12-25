/**
 * Starts `pnpm demo` the way a stranger would, with an empty data folder, and checks that there
 * is work in the queue and that a document can be opened. Then it stops what it started.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const PORT = 4323;
const ADDRESS = `http://localhost:${PORT}`;
const TIMEOUT_MS = 300_000;

const folder = mkdtempSync(path.join(tmpdir(), 'review-desk-demo-'));
const environment = { ...process.env, PORT: String(PORT), REVIEW_DESK_DEMO_DIR: folder };
delete (environment as NodeJS.ProcessEnv)['DATABASE_URL'];
const demo = spawn(process.execPath, ['--import', 'tsx', 'scripts/demo.ts'], {
  env: environment,
  stdio: 'inherit',
});
const ended = new Promise<number | null>((resolve) => demo.once('exit', resolve));

async function ask<Body>(address: string, options?: RequestInit): Promise<Body | null> {
  const response = await fetch(`${ADDRESS}${address}`, options).catch(() => null);
  return response?.ok ? ((await response.json()) as Body) : null;
}

try {
  const startedAt = Date.now();
  let queue = null;
  while (queue === null) {
    if (demo.exitCode !== null) throw new Error('The demo stopped before it was ready.');
    if (Date.now() - startedAt > TIMEOUT_MS) throw new Error('The demo was not ready in five minutes.');
    await new Promise((resolve) => setTimeout(resolve, 500));
    queue = await ask<{ waitingCount: number; finishedCount: number }>('/api/queue');
  }
  const seconds = Math.round((Date.now() - startedAt) / 1000);
  if (queue.waitingCount === 0 || queue.finishedCount === 0) {
    throw new Error(`The demo has no sample data: ${JSON.stringify(queue)}`);
  }
  const headers = { cookie: 'review-desk-reviewer=smoke-test', 'content-type': 'application/json' };
  const held = await ask<{ document: { docId: string } }>('/api/claims', {
    method: 'POST',
    headers,
    body: JSON.stringify({ except: [] }),
  });
  if (!held) throw new Error('No document could be opened.');
  console.log(
    `The demo was ready after ${seconds} s with ${queue.waitingCount} documents, and ${held.document.docId} opened.`,
  );
} finally {
  demo.kill('SIGTERM');
  await ended;
  rmSync(folder, { recursive: true, force: true });
}
