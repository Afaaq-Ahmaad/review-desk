import { z } from 'zod';
import { eventSchema } from '@/core/wire';
import { database } from '@/server/database';
import { saveEvents } from '@/server/documents';
import { post, readBody } from '@/server/http';

const body = z.object({ token: z.uuid(), events: z.array(eventSchema).min(1).max(500) });

export const POST = post(async ({ request, reviewer, docId }) => {
  const { token, events } = await readBody(request, body);
  return saveEvents(database(), reviewer, docId, token, events);
});
