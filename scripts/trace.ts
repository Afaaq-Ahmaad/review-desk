/**
 * pnpm trace <doc_id>: everything that happened to one document, as a tree.
 *
 * Reads the file that REVIEW_DESK_TRACE_FILE names, which is the one of the demo if it is not set.
 */
import './environment';
import { existsSync, readFileSync } from 'node:fs';
import type { StoredSpan } from '../src/server/tracing';

const file = process.env['REVIEW_DESK_TRACE_FILE'] ?? '.data/demo/traces.jsonl';
const docId = process.argv.slice(2).find((argument) => argument !== '--');
if (!docId) {
  console.error('Usage: pnpm trace <doc_id>');
  process.exit(2);
}
if (!existsSync(file)) {
  console.error(`There is no ${file}. Run \`pnpm demo\` first, or set REVIEW_DESK_TRACE_FILE.`);
  process.exit(1);
}

const spans = readFileSync(file, 'utf8')
  .split('\n')
  .filter(Boolean)
  .map((line) => JSON.parse(line) as StoredSpan);
// A document that was imported twice has two traces. The last one is the one that counts.
const traceId = spans.findLast((span) => span.attributes['document.id'] === docId && !span.parentId)?.traceId;
if (!traceId) {
  console.error(`There is no trace of ${docId} in ${file}.`);
  process.exit(1);
}
const inTrace = spans.filter((span) => span.traceId === traceId).sort((a, b) => a.start.localeCompare(b.start));
const start = Date.parse(inTrace[0]?.start ?? '');
console.log(`Trace ${traceId}, ${inTrace.length} spans\n`);
print(null, '');

function print(parentId: string | null, indent: string): void {
  for (const span of inTrace.filter((one) => one.parentId === parentId)) {
    const after = `+${((Date.parse(span.start) - start) / 1000).toFixed(1)} s`.padStart(11);
    const name = `${indent}${span.name}`.padEnd(30);
    const took = `${span.milliseconds.toFixed(1)} ms`.padStart(11);
    console.log(`${after}  ${name} ${took}  ${span.isError ? 'FAILED  ' : ''}${facts(span)}`);
    print(span.spanId, `${indent}  `);
  }
}

function facts(span: StoredSpan): string {
  return Object.entries(span.attributes)
    .filter(([key]) => key !== 'document.id')
    .map(([key, value]) => `${key}=${Array.isArray(value) ? value.join(',') : String(value)}`)
    .join('  ');
}
