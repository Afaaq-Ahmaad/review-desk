import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { NoOpinion, type Asker, type Reply } from './asker';
import { answerSchema, DEFAULT_MODEL, type ModelRequest } from './question';

/** One reply that a model really gave. The key says to which request. */
export const recordingSchema = z.object({
  key: z.string(),
  doc_id: z.string(),
  field: z.string(),
  model: z.string(),
  asked_at: z.string(),
  answer: answerSchema,
  input_tokens: z.number(),
  output_tokens: z.number(),
  milliseconds: z.number(),
});
export type Recording = z.infer<typeof recordingSchema>;

export function readRecordings(file: string): Recording[] {
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => recordingSchema.parse(JSON.parse(line)));
}

/** Plays back replies. It has an answer only for a request that was really made. */
export class RecordedAsker implements Asker {
  readonly source = 'recorded';
  readonly model = DEFAULT_MODEL;
  private readonly recordings: ReadonlyMap<string, Recording>;

  constructor(recordings: readonly Recording[]) {
    this.recordings = new Map(recordings.map((recording) => [recording.key, recording]));
  }

  canAnswer(request: ModelRequest): boolean {
    return this.recordings.has(request.key);
  }

  async ask(request: ModelRequest): Promise<Reply> {
    const recording = this.recordings.get(request.key);
    if (!recording) throw new NoOpinion('There is no recorded answer for this value.');
    return {
      answer: recording.answer,
      inputTokens: recording.input_tokens,
      outputTokens: recording.output_tokens,
      milliseconds: recording.milliseconds,
    };
  }
}
