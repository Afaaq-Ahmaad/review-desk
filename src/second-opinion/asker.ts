import type { Answer, ModelRequest } from './question';

export interface Reply {
  answer: Answer;
  inputTokens: number;
  outputTokens: number;
  milliseconds: number;
}

/**
 * The one place where a model is called. The application uses the Anthropic SDK with a key of the
 * person who runs it, the demo and the tests play back recorded replies, and the measurement in
 * `scripts/` goes through a command line. All of them get the same request.
 */
export interface Asker {
  readonly model: string;
  /** Recorded replies are shown as such. */
  readonly source: 'live' | 'recorded';
  canAnswer(request: ModelRequest): boolean;
  ask(request: ModelRequest, image: Uint8Array): Promise<Reply>;
}

/** No opinion this time, with a sentence for the person who asked. */
export class NoOpinion extends Error {}
