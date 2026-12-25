/** pnpm corrections:export > corrections.jsonl, or pnpm corrections:export --since 2026-12-25T00:00:00Z */
import './environment';
import { parseArgs } from 'node:util';
import { toJsonLines } from '../src/core/corrections';
import { openFromEnvironment } from '../src/server/database';
import { exportCorrections } from '../src/server/export';
import { startTracing } from '../src/server/tracing';

const { values } = parseArgs({ options: { since: { type: 'string' } } });
const stopTracing = startTracing();
const database = openFromEnvironment();
process.stdout.write(toJsonLines(await exportCorrections(database, values.since)));
await database.close();
await stopTracing();
