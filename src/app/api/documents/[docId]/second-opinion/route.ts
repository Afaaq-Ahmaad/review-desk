import { z } from 'zod';
import { database } from '@/server/database';
import { post, readBody } from '@/server/http';
import { askSecondOpinion, currentAsker } from '@/server/second-opinion';

const body = z.object({ token: z.uuid(), field: z.string().max(80) });

/** Sends the picture to a model, because a person pressed the button for it. */
export const POST = post(async ({ request, reviewer, docId }) => {
  const { token, field } = await readBody(request, body);
  return askSecondOpinion(database(), currentAsker(), { reviewer, docId, token }, field);
});
