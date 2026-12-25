import { z } from 'zod';
import { database } from '@/server/database';
import { renewClaim } from '@/server/documents';
import { post, readBody } from '@/server/http';

const body = z.object({ token: z.uuid() });

export const POST = post(async ({ request, reviewer, docId }) => {
  const { token } = await readBody(request, body);
  return { expiresAt: await renewClaim(database(), reviewer, docId, token) };
});
