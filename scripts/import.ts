/** pnpm documents:import <folder or file.json> ... */
import './environment';
import { openFromEnvironment } from '../src/server/database';
import { filesUnder, formatReport, importFiles } from '../src/server/import';
import { migrate } from '../src/server/migrate';
import { startTracing } from '../src/server/tracing';

const targets = process.argv.slice(2).filter((argument) => argument !== '--');
if (targets.length === 0) {
  console.error('Usage: pnpm documents:import <folder or file.json> ...');
  process.exit(2);
}
const stopTracing = startTracing();
const database = openFromEnvironment();
await migrate(database);
const report = [];
for (const target of targets) report.push(...(await importFiles(database, await filesUnder(target))));
console.log(formatReport(report));
await database.close();
await stopTracing();
process.exit(report.some((line) => line.outcome === 'rejected') ? 1 : 0);
