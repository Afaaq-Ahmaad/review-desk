/**
 * Records a second opinion on every value in doubt in the sample documents, for the demo and the
 * tests. Asks only what is not recorded yet, four at a time, and drops answers to old questions.
 *
 *   pnpm record:samples
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { parseExtraction } from '../src/core/extraction';
import { fieldsOf, isInDoubt } from '../src/core/fields';
import { requestFor, type ModelRequest } from '../src/second-opinion/question';
import { readRecordings, type Recording } from '../src/second-opinion/recorded';
import { readImageHeader } from '../src/server/image-header';
import { askAll } from './ask-all';

const FILE = 'samples/second-opinion.jsonl';

export interface SampleQuestion {
  docId: string;
  field: string;
  request: ModelRequest;
  image: Buffer;
}

export function sampleQuestions(): SampleQuestion[] {
  return ['samples/cord', 'samples/drawn/queue'].flatMap((folder) =>
    readdirSync(folder)
      .filter((name) => name.endsWith('.json'))
      .sort()
      .flatMap((name) => {
        const parsed = parseExtraction(readFileSync(path.join(folder, name), 'utf8'));
        if (!parsed.ok) throw new Error(`${name}: ${parsed.problems.join(' ')}`);
        const { extraction } = parsed;
        const image = readFileSync(path.join(folder, extraction.image));
        const header = readImageHeader(image);
        if (!header) throw new Error(`${extraction.image} is not an image.`);
        const sha256 = createHash('sha256').update(image).digest('hex');
        return fieldsOf(extraction)
          .filter((field) => field.row === null && isInDoubt(field))
          .map((field) => ({
            docId: extraction.doc_id,
            field: field.key,
            image,
            request: requestFor({
              field: field.key,
              box: field.box,
              image: { sha256, mediaType: header.mediaType },
            }),
          }));
      }),
  );
}

if (process.argv[1]?.endsWith('record-samples.ts')) {
  const questions = sampleQuestions();
  const keys = new Set(questions.map((question) => question.request.key));
  const known = readRecordings(FILE).filter((recording) => keys.has(recording.key));
  const save = (all: Recording[]): void =>
    writeFileSync(FILE, all.map((recording) => `${JSON.stringify(recording)}\n`).join(''));
  await askAll(questions, known, save);
}
