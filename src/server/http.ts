import { cookies } from 'next/headers';
import { z } from 'zod';
import { REVIEWER_PATTERN } from '@/core/wire';

export const REVIEWER_COOKIE = 'review-desk-reviewer';

/** The name this browser picked. It is not a login: anybody can pick any name. */
export async function currentReviewer(): Promise<string | null> {
  const value = (await cookies()).get(REVIEWER_COOKIE)?.value;
  return value && REVIEWER_PATTERN.test(value) ? value : null;
}

/** An answer other than 200, with a sentence that the page can show as it is. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

interface PostContext {
  request: Request;
  reviewer: string;
  docId: string;
}

/** Next leaves `params` out for routes without a [segment]. */
type RouteContext = { params?: Promise<{ docId?: string }> };

/** Wraps a POST route: same site only, a reviewer has to be known, errors become JSON. */
export function post(
  handle: (context: PostContext) => Promise<unknown>,
): (request: Request, context: RouteContext) => Promise<Response> {
  return (request, { params }) =>
    answer(async () => {
      refuseOtherSites(request);
      const reviewer = await currentReviewer();
      if (!reviewer) throw new HttpError(401, 'Pick a name first.');
      return handle({ request, reviewer, docId: (await params)?.docId ?? '' });
    });
}

export async function answer(work: () => Promise<unknown>): Promise<Response> {
  try {
    const body = await work();
    return body instanceof Response ? body : Response.json(body);
  } catch (error) {
    if (error instanceof HttpError) {
      return Response.json({ error: error.message }, { status: error.status });
    }
    console.error(error);
    return Response.json({ error: 'The server had a problem. Nothing was lost.' }, { status: 500 });
  }
}

export function refuseOtherSites(request: Request): void {
  const site = request.headers.get('sec-fetch-site');
  if (site && site !== 'same-origin' && site !== 'none') {
    throw new HttpError(403, 'Requests from other sites are not accepted.');
  }
}

export async function readBody<Schema extends z.ZodType>(
  request: Request,
  schema: Schema,
): Promise<z.infer<Schema>> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new HttpError(400, 'The request is not valid JSON.');
  }
  const result = schema.safeParse(body);
  if (!result.success) throw new HttpError(400, z.prettifyError(result.error));
  return result.data;
}
