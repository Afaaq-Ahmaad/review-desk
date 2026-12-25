/**
 * Asks through `claude -p` instead of the SDK: the same request, on a plan instead of an API key.
 * Only the recordings are made this way. The application itself uses the SDK.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import { NoOpinion, type Asker, type Reply } from '../src/second-opinion/asker';
import { answerSchema, DEFAULT_MODEL, type ModelRequest } from '../src/second-opinion/question';

const TIMEOUT_MS = 180_000;

const resultSchema = z.object({
  type: z.literal('result'),
  is_error: z.boolean(),
  result: z.string().optional(),
  structured_output: answerSchema.optional(),
  duration_api_ms: z.number(),
  usage: z.object({
    input_tokens: z.number(),
    cache_creation_input_tokens: z.number(),
    cache_read_input_tokens: z.number(),
    output_tokens: z.number(),
  }),
});

export class CommandLineAsker implements Asker {
  readonly source = 'live';
  readonly model = DEFAULT_MODEL;

  canAnswer(): boolean {
    return true;
  }

  async ask(request: ModelRequest, image: Uint8Array): Promise<Reply> {
    const source = {
      type: 'base64',
      media_type: request.image.mediaType,
      data: Buffer.from(image).toString('base64'),
    };
    const content = [{ type: 'image', source }, { type: 'text', text: request.text }];
    const output = await run(request, JSON.stringify({ type: 'user', message: { role: 'user', content } }));
    const last = output.split('\n').findLast((line) => line.includes('"type":"result"'));
    const parsed = resultSchema.safeParse(last ? JSON.parse(last) : null);
    if (!parsed.success) throw new NoOpinion(`No result: ${output.slice(-300)}`);
    const { is_error, result, structured_output, usage, duration_api_ms } = parsed.data;
    if (is_error || !structured_output) throw new NoOpinion(result ?? 'No structured answer.');
    return {
      answer: structured_output,
      inputTokens: usage.input_tokens + usage.cache_creation_input_tokens + usage.cache_read_input_tokens,
      outputTokens: usage.output_tokens,
      milliseconds: Math.round(duration_api_ms),
    };
  }
}

/** An empty folder and no settings, so that nothing on this machine gets into the prompt. */
async function run(request: ModelRequest, input: string): Promise<string> {
  const folder = mkdtempSync(path.join(tmpdir(), 'second-opinion-'));
  // The command line does not know the address in `$schema`.
  const { $schema: _, ...schema } = z.toJSONSchema(answerSchema);
  const options: [string, string?][] = [
    ['-p'],
    ['--model', request.model],
    ['--effort', request.effort],
    ['--system-prompt', request.system],
    ['--input-format', 'stream-json'],
    ['--output-format', 'stream-json'],
    ['--verbose'],
    ['--json-schema', JSON.stringify(schema)],
    ['--tools', ''],
    ['--strict-mcp-config'],
    ['--setting-sources', ''],
    ['--disable-slash-commands'],
    ['--no-session-persistence'],
  ];
  try {
    return await new Promise((resolve, reject) => {
      const child = spawn('claude', options.flat() as string[], { cwd: folder, timeout: TIMEOUT_MS });
      let output = '';
      for (const stream of [child.stdout, child.stderr]) {
        stream.on('data', (chunk: Buffer) => (output += chunk.toString()));
      }
      // When it stops early, what it printed says more than the broken pipe.
      child.stdin.on('error', () => {});
      child.once('error', reject);
      child.once('close', () => resolve(output));
      child.stdin.end(`${input}\n`);
    });
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}
