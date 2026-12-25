import { readdirSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { parseExtraction, type Extraction } from '@/core/extraction';
import { checksOf, openFields, replay, subjectOf } from '@/core/review';

const FOLDER = 'samples/cord';
const names = readdirSync(FOLDER).filter((name) => name.endsWith('.json'));

function read(name: string): Extraction {
  const parsed = parseExtraction(readFileSync(`${FOLDER}/${name}`, 'utf8'));
  if (!parsed.ok) throw new Error(parsed.problems.join('\n'));
  return parsed.extraction;
}

test('there are ten real receipts', () => {
  expect(names).toHaveLength(10);
});

test.each(names)('%s: our checks say the same as the ones of the producer', (name) => {
  const extraction = read(name);
  const ours = checksOf(replay(subjectOf(extraction), []))
    .filter((check) => check.ok !== null)
    .map(({ id, ok }) => ({ id, ok }));
  const theirs = extraction.checks.map(({ id, ok }) => ({ id, ok }));
  expect(ours).toEqual(theirs);
});

test('nobody is asked about a field that every reader found to be absent', () => {
  const openIn = (name: string): string[] =>
    openFields(replay(subjectOf(read(name)), [])).map((field) => field.key);
  expect(openIn('cord-validation-0061.json')).toEqual(['total', 'change']);
  expect(openIn('cord-validation-0094.json')).toEqual(['service', 'discount']);
});
