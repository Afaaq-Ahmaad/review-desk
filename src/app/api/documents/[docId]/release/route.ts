import { z } from 'zod';
import { database } from '@/server/database';
import { releaseClaim } from '@/server/documents';
import { post, readBody } from '@/server/http';

const body = z.object({ token: z.uuid(), why: z.enum(['released', 'skipped']) });

export const POST = post(async ({ request, reviewer, docId }) => {
  const { token, why } = await readBody(request, body);
  return { released: await releaseClaim(database(), reviewer, docId, token, why) };
});
