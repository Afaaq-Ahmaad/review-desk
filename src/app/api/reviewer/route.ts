import { cookies } from 'next/headers';
import { z } from 'zod';
import { toReviewerId } from '@/core/wire';
import { answer, HttpError, readBody, refuseOtherSites, REVIEWER_COOKIE } from '@/server/http';

const YEAR = 60 * 60 * 24 * 365;

export function POST(request: Request): Promise<Response> {
  return answer(async () => {
    refuseOtherSites(request);
    const { name } = await readBody(request, z.object({ name: z.string().max(200) }));
    const reviewer = toReviewerId(name);
    if (!reviewer) throw new HttpError(422, 'A name needs at least one letter or digit.');
    (await cookies()).set(REVIEWER_COOKIE, reviewer, {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: YEAR,
    });
    return { reviewer };
  });
}
