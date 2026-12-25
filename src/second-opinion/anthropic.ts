import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { NoOpinion, type Asker, type Reply } from './asker';
import { answerSchema, DEFAULT_MODEL, type ModelRequest } from './question';

const TIMEOUT_MS = 30_000;
/** The answer is short, but thinking counts too, and output that fails the schema as well. */
const MAX_TOKENS = 4000;

/** Asks through the official SDK, with the key that is in the environment. */
export class AnthropicAsker implements Asker {
  readonly source = 'live';
  private readonly client: Pick<Anthropic, 'messages'>;

  constructor(
    readonly model: string = DEFAULT_MODEL,
    client?: Pick<Anthropic, 'messages'>,
  ) {
    this.client = client ?? new Anthropic({ timeout: TIMEOUT_MS, maxRetries: 1 });
  }

  canAnswer(): boolean {
    return true;
  }

  async ask(request: ModelRequest, image: Uint8Array): Promise<Reply> {
    const startedAt = performance.now();
    const message = await this.send(request, image);
    if (message.stop_reason === 'refusal') {
      throw new NoOpinion(`${this.model} did not want to read this document.`);
    }
    if (message.stop_reason !== 'end_turn' || !message.parsed_output) {
      throw new NoOpinion(`${this.model} gave no usable answer. Asking again may help.`);
    }
    return {
      answer: message.parsed_output,
      inputTokens: message.usage.input_tokens,
      outputTokens: message.usage.output_tokens,
      milliseconds: Math.round(performance.now() - startedAt),
    };
  }

  private async send(request: ModelRequest, image: Uint8Array) {
    try {
      return await this.client.messages.parse({
        model: request.model,
        max_tokens: MAX_TOKENS,
        system: request.system,
        output_config: { effort: request.effort, format: zodOutputFormat(answerSchema) },
        messages: [
          {
            role: 'user',
            content: [
              {
                type: 'image',
                source: {
                  type: 'base64',
                  media_type: request.image.mediaType,
                  data: Buffer.from(image).toString('base64'),
                },
              },
              { type: 'text', text: request.text },
            ],
          },
        ],
      });
    } catch (error) {
      throw new NoOpinion(sentenceFor(error, this.model), { cause: error });
    }
  }
}

function sentenceFor(error: unknown, model: string): string {
  if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
    return 'The key for the second opinion was refused. Whoever runs this server has to look at it.';
  }
  if (error instanceof Anthropic.RateLimitError) return `${model} is over its limit. Try again in a minute.`;
  if (error instanceof Anthropic.NotFoundError) return `There is no model ${model} for this key.`;
  if (error instanceof Anthropic.APIConnectionError) return `${model} could not be reached.`;
  if (error instanceof Anthropic.APIError) return `${model} answered with an error (${error.status}).`;
  return `${model} gave no usable answer. Asking again may help.`;
}
