import { z } from 'zod';
import { toJsonLines } from '@/core/corrections';
import { database } from '@/server/database';
import { exportCorrections } from '@/server/export';
import { answer, HttpError } from '@/server/http';

/** GET /api/export, or /api/export?since=2026-12-25T00:00:00Z for the newer part. */
export function GET(request: Request): Promise<Response> {
  return answer(async () => {
    const since = new URL(request.url).searchParams.get('since') ?? undefined;
    if (since !== undefined && !z.iso.datetime({ offset: true }).safeParse(since).success) {
      throw new HttpError(400, 'since must be a time such as 2026-12-25T00:00:00Z.');
    }
    const lines = toJsonLines(await exportCorrections(database(), since));
    return new Response(lines, {
      headers: {
        'content-type': 'application/x-ndjson; charset=utf-8',
        'content-disposition': 'attachment; filename="corrections.jsonl"',
      },
    });
  });
}
