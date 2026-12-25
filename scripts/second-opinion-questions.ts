/** The questions of the second-opinion measurement, and where its files are. */
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { requestFor, type ModelRequest } from '../src/second-opinion/question';

export const QUESTIONS = 'results/second-opinion/questions.jsonl';
export const ANSWERS = 'results/second-opinion/answers.jsonl';

const questionSchema = z.object({
  doc_id: z.string(),
  field: z.string(),
  /** What each reader said, as printed. */
  votes: z.record(z.string(), z.string().nullable()),
  /** What the vote of the readers put forward: the value a person would see first. */
  put_forward: z.string().nullable(),
  /** What is really printed there, according to the CORD labels. The model never gets it. */
  label: z.string().nullable(),
  box: z.tuple([z.number(), z.number(), z.number(), z.number()]).nullable(),
  image: z.string(),
  /** The photographs of CORD, or copies of them that were damaged on purpose. */
  set: z.enum(['photographs', 'poor copies']),
  sha256: z.string(),
});
export type MeasuredQuestion = z.infer<typeof questionSchema>;

export function readQuestions(): MeasuredQuestion[] {
  return readFileSync(QUESTIONS, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => questionSchema.parse(JSON.parse(line)));
}

export function requestOf({ field, box, image, sha256 }: MeasuredQuestion): ModelRequest {
  const mediaType = image.endsWith('.png') ? 'image/png' : 'image/jpeg';
  return requestFor({ field, box, image: { sha256, mediaType } });
}
