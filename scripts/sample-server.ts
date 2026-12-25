/** The built application with the sample documents in a Postgres, for scripts that look at it. */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { chromium, type Browser } from '@playwright/test';
import { openPostgres, type Database } from '../src/server/database';
import { migrate } from '../src/server/migrate';
import { addHistory, addQueue } from './demo-data';

export interface SampleServer {
  address: string;
  database: Database;
  stop: () => Promise<void>;
}

export async function startSampleServer(port: number, options: { history: boolean }): Promise<SampleServer> {
  const url = process.env['TEST_DATABASE_URL'];
  if (!url) throw new Error('TEST_DATABASE_URL is not set. scripts/with-postgres.ts provides it.');
  const database = openPostgres(url);
  await migrate(database);
  await database.script(
    `alter table events disable trigger events_append_only;
     truncate corrections, events, documents, images, reviewers;
     alter table events enable trigger events_append_only;`,
  );
  if (options.history) await addHistory(database);
  await addQueue(database);

  const address = `http://localhost:${port}`;
  const server = spawn(
    process.execPath,
    ['node_modules/next/dist/bin/next', 'start', '-H', 'localhost', '-p', String(port)],
    {
      env: {
        ...process.env,
        DATABASE_URL: url,
        REVIEW_DESK_RECORDED_OPINIONS: path.resolve('samples/second-opinion.jsonl'),
      },
      stdio: 'ignore',
    },
  );
  const stop = async (): Promise<void> => {
    server.kill('SIGTERM');
    await database.close();
  };
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const isUp = await fetch(`${address}/api/queue`).then((response) => response.ok, () => false);
    if (isUp) return { address, database, stop };
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  await stop();
  throw new Error('The server did not start.');
}

/** The Chrome that is installed, or in CI the Chromium that Playwright brings. */
export const launchBrowser = (): Promise<Browser> =>
  chromium.launch(process.env['CI'] ? {} : { channel: 'chrome' });
