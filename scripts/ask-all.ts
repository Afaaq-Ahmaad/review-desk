import { NoOpinion } from '../src/second-opinion/asker';
import type { ModelRequest } from '../src/second-opinion/question';
import type { Recording } from '../src/second-opinion/recorded';
import { CommandLineAsker } from './command-line-asker';

const AT_A_TIME = 4;

interface Asked {
  docId: string;
  field: string;
  request: ModelRequest;
  image: Buffer;
}

/** Asks what is not in `known` yet and saves after every answer, so a stop costs nothing. */
export async function askAll(
  questions: readonly Asked[],
  known: readonly Recording[],
  save: (all: Recording[]) => void,
): Promise<Recording[]> {
  const asker = new CommandLineAsker();
  const byKey = new Map(known.map((recording) => [recording.key, recording]));
  const waiting = questions.filter((question) => !byKey.has(question.request.key));
  console.log(`${questions.length} questions, ${waiting.length} to ask.`);

  const inOrder = (): Recording[] =>
    questions.flatMap((question) => byKey.get(question.request.key) ?? []);
  save(inOrder());

  await Promise.all(
    Array.from({ length: AT_A_TIME }, async () => {
      for (let next = waiting.shift(); next; next = waiting.shift()) {
        const { docId, field, request, image } = next;
        try {
          const reply = await asker.ask(request, image);
          byKey.set(request.key, {
            key: request.key,
            doc_id: docId,
            field,
            model: request.model,
            asked_at: new Date().toISOString(),
            answer: reply.answer,
            input_tokens: reply.inputTokens,
            output_tokens: reply.outputTokens,
            milliseconds: reply.milliseconds,
          });
          save(inOrder());
          console.log(`${docId} ${field}: ${JSON.stringify(reply.answer)}`);
        } catch (error) {
          if (!(error instanceof NoOpinion)) throw error;
          console.error(`${docId} ${field}: ${error.message}`);
          if (/limit/i.test(error.message)) waiting.length = 0;
        }
      }
    }),
  );
  return inOrder();
}
