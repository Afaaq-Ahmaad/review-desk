/**
 * `pnpm demo`: the whole application with sample data, an embedded database and nothing to set
 * up. `pnpm demo --fresh` starts again from the beginning.
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { openEmbedded } from '../src/server/database';
import { migrate } from '../src/server/migrate';
import { startTracing } from '../src/server/tracing';
import { addHistory, addQueue } from './demo-data';

const PORT = process.env['PORT'] ?? '4320';
const DIRECTORY = path.resolve(process.env['REVIEW_DESK_DEMO_DIR'] ?? '.data/demo');
const DATA = path.join(DIRECTORY, 'postgres');
const TRACES = path.join(DIRECTORY, 'traces.jsonl');
const READY = path.join(DIRECTORY, 'ready');
const NEXT = path.resolve('node_modules/next/dist/bin/next');

function isBuildCurrent(): boolean {
  const build = path.resolve('.next/BUILD_ID');
  if (!existsSync(build)) return false;
  const builtAt = statSync(build).mtimeMs;
  const sources = readdirSync('src', { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name));
  return [...sources, 'package.json', 'next.config.ts'].every((file) => statSync(file).mtimeMs < builtAt);
}

if (process.argv.includes('--fresh')) rmSync(READY, { force: true });

if (!existsSync(READY)) {
  console.log('Filling an embedded Postgres with sample receipts.');
  // Data without the marker is from a run that was stopped half way.
  rmSync(DATA, { recursive: true, force: true });
  rmSync(TRACES, { force: true });
  process.env['REVIEW_DESK_TRACE_FILE'] = TRACES;
  const stopTracing = startTracing();
  const database = openEmbedded(DATA);
  await migrate(database);
  await addHistory(database);
  await addQueue(database);
  await database.close();
  await stopTracing();
  writeFileSync(READY, new Date().toISOString());
}

if (!isBuildCurrent()) {
  console.log('Building the application. This happens once and takes about half a minute.');
  const built = spawnSync(process.execPath, [NEXT, 'build'], { stdio: 'inherit' });
  if (built.status !== 0) process.exit(built.status ?? 1);
}

console.log(`\nOpen http://localhost:${PORT} and press Enter. Ctrl C stops the demo.\n`);
const environment = {
  ...process.env,
  REVIEW_DESK_DEMO_DIR: DATA,
  REVIEW_DESK_RECORDED_OPINIONS: path.resolve('samples/second-opinion.jsonl'),
  REVIEW_DESK_TRACE_FILE: TRACES,
};
// A database that happens to be set in this shell is not touched by the demo.
delete (environment as NodeJS.ProcessEnv)['DATABASE_URL'];
const server = spawn(process.execPath, [NEXT, 'start', '-H', 'localhost', '-p', PORT], {
  stdio: 'inherit',
  env: environment,
});
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => server.kill(signal));
server.once('exit', (code) => process.exit(code ?? 0));
