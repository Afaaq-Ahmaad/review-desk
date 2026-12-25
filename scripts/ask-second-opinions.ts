/**
 * Asks the model every question of the measurement that has no stored answer yet. Needs the
 * CORD validation photographs, which are not in this repository.
 *
 *   pnpm ask:second-opinions <folder with the photographs>
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { readRecordings, type Recording } from '../src/second-opinion/recorded';
import { askAll } from './ask-all';
import { ANSWERS, readQuestions, requestOf } from './second-opinion-questions';

const folder = process.argv.slice(2).find((argument) => argument !== '--');
if (!folder) {
  console.error('Usage: pnpm ask:second-opinions <folder with the photographs>');
  process.exit(2);
}
const questions = readQuestions().map((question) => ({
  docId: question.doc_id,
  field: question.field,
  request: requestOf(question),
  image: readFileSync(path.join(folder, question.image)),
}));
const save = (all: Recording[]): void =>
  writeFileSync(ANSWERS, all.map((recording) => `${JSON.stringify(recording)}\n`).join(''));
await askAll(questions, existsSync(ANSWERS) ? readRecordings(ANSWERS) : [], save);
