import Anthropic from '@anthropic-ai/sdk';
import { describe, expect, test, vi } from 'vitest';
import { AnthropicAsker } from '@/second-opinion/anthropic';
import { requestFor, type Question } from '@/second-opinion/question';
import { askableFields, askerFromEnvironment } from '@/server/second-opinion';
import { fieldsOf } from '@/core/fields';
import { extraction } from '../helpers';

const question: Question = {
  field: 'change',
  box: [0.7, 0.8, 0.1, 0.04],
  image: { sha256: 'a'.repeat(64), mediaType: 'image/jpeg' },
};
const answer = { line: 'Kembali 1,800', value: '1,800', readable: true };

/** Stands in for the SDK: one reply, or one error, and a record of what was sent. */
function client(reply: Record<string, unknown> | Error) {
  const parse = vi.fn(async (_body: Record<string, unknown>) => {
    if (reply instanceof Error) throw reply;
    return { stop_reason: 'end_turn', usage: { input_tokens: 1500, output_tokens: 60 }, ...reply };
  });
  return { parse, asker: new AnthropicAsker('claude-opus-5-6', { messages: { parse } } as never) };
}

describe('the question', () => {
  test('does not say what the readers read', () => {
    const { system, text } = requestFor(question);
    expect(text).toMatch(/^Read the change: the amount the customer got back\. It may be near 75% from the left/);
    expect(`${system} ${text}`).not.toMatch(/1,800|reader|vote|disagree/);
  });

  test('has another key when anything in it changes', () => {
    const keys = [
      requestFor(question),
      requestFor(question, 'claude-sonnet-5-6'),
      requestFor({ ...question, field: 'total' }),
      requestFor({ ...question, box: null }),
      requestFor({ ...question, image: { ...question.image, sha256: 'b'.repeat(64) } }),
    ].map((request) => request.key);
    expect(new Set(keys).size).toBe(5);
    expect(requestFor(question).key).toBe(keys[0]);
  });
});

describe('asking through the SDK', () => {
  const request = requestFor(question);

  test('sends the picture and a schema, and gives the answer back', async () => {
    const { asker, parse } = client({ parsed_output: answer });
    expect(await asker.ask(request, Buffer.from('jpeg'))).toMatchObject({ answer, inputTokens: 1500 });
    const sent = parse.mock.calls[0]?.[0];
    expect(sent).toMatchObject({
      model: 'claude-opus-5-6',
      output_config: { effort: 'low', format: { type: 'json_schema' } },
      messages: [
        {
          role: 'user',
          content: [
            { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'anBlZw==' } },
            { type: 'text', text: request.text },
          ],
        },
      ],
    });
  });

  test.each([
    [{ stop_reason: 'refusal', parsed_output: null }, 'claude-opus-5-6 did not want to read this document.'],
    [{ stop_reason: 'max_tokens', parsed_output: null }, /^claude-opus-5-6 gave no usable answer/],
    [{ stop_reason: 'schema_enforcement_failed', parsed_output: null }, /^claude-opus-5-6 gave no usable answer/],
    [new Anthropic.APIConnectionError({ message: 'down' }), 'claude-opus-5-6 could not be reached.'],
    [
      new Anthropic.RateLimitError(429, undefined, 'slow down', new Headers()),
      'claude-opus-5-6 is over its limit. Try again in a minute.',
    ],
    [
      new Anthropic.AuthenticationError(401, undefined, 'no', new Headers()),
      'The key for the second opinion was refused. Whoever runs this server has to look at it.',
    ],
    [new SyntaxError('cut-off JSON'), /^claude-opus-5-6 gave no usable answer/],
  ])('says in words what went wrong (%#)', async (reply, words) => {
    await expect(client(reply).asker.ask(request, Buffer.from('jpeg'))).rejects.toThrow(words);
  });
});

describe('without a key', () => {
  test('there is nobody to ask, so nothing can be asked', () => {
    expect(askerFromEnvironment({} as NodeJS.ProcessEnv)).toBeNull();
    expect(askableFields(null, fieldsOf(extraction()), question.image)).toEqual([]);
  });

  test('with one, every named field can be asked about, and no item', () => {
    const { asker } = client({});
    expect(askableFields(asker, fieldsOf(extraction()), question.image)).toEqual(['subtotal', 'total']);
  });
});
