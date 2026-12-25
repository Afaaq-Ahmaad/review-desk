import { z } from 'zod';
import { database } from '@/server/database';
import { claimNext } from '@/server/documents';
import { post, readBody } from '@/server/http';

const body = z.object({ except: z.array(z.string().max(120)).max(20) });

/** The next document for this person, or null when nothing is waiting. */
export const POST = post(async ({ request, reviewer }) => {
  const { except } = await readBody(request, body);
  return claimNext(database(), reviewer, except);
});
