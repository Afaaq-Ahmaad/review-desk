/** pnpm export > corrections.jsonl, or pnpm export --since 2026-12-25T00:00:00Z */
import { parseArgs } from 'node:util';
import { toJsonLines } from '../src/core/corrections';
import { openFromEnvironment } from '../src/server/database';
import { readCorrections } from '../src/server/export';

const { values } = parseArgs({ options: { since: { type: 'string' } } });
const database = openFromEnvironment();
process.stdout.write(toJsonLines(await readCorrections(database, values.since)));
await database.close();
