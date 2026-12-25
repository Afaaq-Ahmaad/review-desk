import type { ReviewEvent } from '@/core/review';
import type { Claim, ClaimResult, DocumentView, SaveResult } from '@/server/documents';
import type { AskResult } from '@/server/second-opinion';
import type { SendResult } from './outbox';

export interface Held {
  document: DocumentView;
  claim: Claim;
}

/** Null stands for "the server could not be reached", which is never the person's fault. */
export interface DeskApi {
  claimNext(except: string[]): Promise<{ held: Held | null } | null>;
  claim(docId: string): Promise<ClaimResult | null>;
  send(docId: string, token: string, events: ReviewEvent[]): Promise<SendResult>;
  heartbeat(docId: string, token: string): Promise<{ expiresAt: string | null } | null>;
  release(docId: string, token: string, why: 'released' | 'skipped'): Promise<boolean>;
  secondOpinion(docId: string, token: string, field: string): Promise<AskResult | null>;
}

const TIMEOUT = 10_000;
/** A model takes longer than a database, and one retry is included. */
const MODEL_TIMEOUT = 65_000;

type Answer<Body> = { ok: true; body: Body } | { ok: false; words: string } | null;

async function send<Body>(
  path: string,
  body: unknown,
  { keepalive = false, timeout = TIMEOUT } = {},
): Promise<Answer<Body>> {
  try {
    const response = await fetch(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeout),
      keepalive,
    });
    if (response.ok) return { ok: true, body: (await response.json()) as Body };
    // A server that is restarting, or a name that is gone. The change stays and is sent again.
    if (response.status >= 500 || response.status === 401) return null;
    const { error } = (await response.json()) as { error?: string };
    return { ok: false, words: error ?? `The server answered ${response.status}.` };
  } catch {
    return null;
  }
}

const documentPath = (docId: string, action: string): string =>
  `/api/documents/${encodeURIComponent(docId)}/${action}`;

export const httpApi: DeskApi = {
  async claimNext(except) {
    const answer = await send<Held | null>('/api/claims', { except });
    return answer?.ok ? { held: answer.body } : null;
  },

  async claim(docId) {
    const answer = await send<ClaimResult>(documentPath(docId, 'claim'), {});
    return answer?.ok ? answer.body : null;
  },

  async send(docId, token, events) {
    const answer = await send<SaveResult>(documentPath(docId, 'events'), { token, events });
    if (!answer) return { kind: 'unreachable' };
    if (!answer.ok) return { kind: 'refused', words: answer.words };
    const result = answer.body;
    if (result.ok) return { kind: 'saved', events: result.events, refused: result.refused };
    return { kind: 'lost', by: result.why === 'lost' ? result.by : null };
  },

  async heartbeat(docId, token) {
    const answer = await send<{ expiresAt: string | null }>(documentPath(docId, 'heartbeat'), {
      token,
    });
    return answer?.ok ? answer.body : null;
  },

  async release(docId, token, why) {
    const answer = await send<{ released: boolean }>(
      documentPath(docId, 'release'),
      { token, why },
      { keepalive: true },
    );
    return answer?.ok === true && answer.body.released;
  },

  async secondOpinion(docId, token, field) {
    const answer = await send<AskResult>(
      documentPath(docId, 'second-opinion'),
      { token, field },
      { timeout: MODEL_TIMEOUT },
    );
    if (!answer) return null;
    return answer.ok ? answer.body : { ok: false, words: answer.words };
  },
};
