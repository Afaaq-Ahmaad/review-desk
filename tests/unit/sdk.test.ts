import { createServer, type IncomingMessage, type Server } from 'node:http';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Anthropic from '@anthropic-ai/sdk';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { AnthropicAsker } from '@/second-opinion/anthropic';
import { requestFor } from '@/second-opinion/question';
import { startTracing, type StoredSpan } from '@/server/tracing';

/** The real SDK against a server that answers like the API. It shows what goes over the wire. */

const folder = mkdtempSync(path.join(tmpdir(), 'review-desk-sdk-'));
const file = path.join(folder, 'traces.jsonl');
const seen: { headers: IncomingMessage['headers']; body: Record<string, unknown> }[] = [];
let api: Server;
let client: Anthropic;
let stopTracing: () => Promise<void>;

beforeAll(async () => {
  stopTracing = startTracing({ ...process.env, REVIEW_DESK_TRACE_FILE: file });
  api = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += String(chunk);
    seen.push({ headers: request.headers, body: JSON.parse(body) as Record<string, unknown> });
    response.setHeader('content-type', 'application/json');
    response.end(
      JSON.stringify({
        id: 'msg_test',
        type: 'message',
        role: 'assistant',
        model: 'claude-opus-5-6',
        content: [{ type: 'text', text: '{"line":"TOTAL 45,500","value":"45,500","readable":true}' }],
        stop_reason: 'end_turn',
        stop_sequence: null,
        usage: { input_tokens: 900, output_tokens: 40 },
      }),
    );
  });
  await new Promise<void>((resolve) => api.listen(0, '127.0.0.1', resolve));
  const { port } = api.address() as AddressInfo;
  client = new Anthropic({ apiKey: 'not-a-key', baseURL: `http://127.0.0.1:${port}`, maxRetries: 0 });
});
afterAll(async () => {
  await stopTracing();
  api.close();
  rmSync(folder, { recursive: true });
});

test('one request with the picture, the question and the form of the answer', async () => {
  const image = { sha256: 'a'.repeat(64), mediaType: 'image/png' as const };
  const request = requestFor({ field: 'total', box: null, image });
  const reply = await new AnthropicAsker(undefined, client).ask(request, Buffer.from('picture'));
  expect(reply).toMatchObject({ answer: { value: '45,500', readable: true }, inputTokens: 900, outputTokens: 40 });

  expect(seen).toHaveLength(1);
  expect(seen[0]?.body).toMatchObject({
    model: 'claude-opus-5-6',
    output_config: { effort: 'low', format: { type: 'json_schema' } },
    messages: [
      {
        role: 'user',
        content: [
          { type: 'image', source: { media_type: 'image/png', data: Buffer.from('picture').toString('base64') } },
          { type: 'text', text: request.text },
        ],
      },
    ],
  });
});

test('the SDK adds its own span, with the tokens and without the prompt', () => {
  const text = readFileSync(file, 'utf8');
  const spans = text.trim().split('\n').map((line) => JSON.parse(line) as StoredSpan);
  expect(spans.map((span) => span.attributes)).toContainEqual(
    expect.objectContaining({ 'gen_ai.usage.input_tokens': 900, 'gen_ai.usage.output_tokens': 40 }),
  );
  expect(text).not.toContain('Read the total');
  expect(text).not.toContain('45,500');
});
