import { beforeEach, describe, expect, test, vi } from 'vitest';
import { settleChange, valueOf, type ReviewEvent } from '@/core/review';
import { subjectOf } from '@/core/review';
import type { DeskApi, Held } from '@/desk/api';
import type { SendResult } from '@/desk/outbox';
import { DeskSession } from '@/desk/session';
import { extraction, memoryStorage } from '../helpers';

/** A server with a queue of three documents, in memory. */
class FakeApi implements DeskApi {
  queue = ['a', 'b', 'c'];
  events = new Map<string, ReviewEvent[]>();
  released: string[] = [];
  isUp = true;
  refuseWith: string | null = null;

  private held(docId: string): Held {
    return {
      claim: { token: `token-${docId}`, expiresAt: '' },
      document: {
        docId,
        image: { url: `/${docId}.png`, width: 100, height: 200 },
        source: {},
        runId: 'run-1',
        subject: subjectOf(extraction()),
        reasons: [],
        events: this.events.get(docId) ?? [],
        opinions: [],
        canAsk: ['total'],
      },
    };
  }

  claimNext = async (except: string[]) => {
    if (!this.isUp) return null;
    const docId = this.queue.find((id) => !except.includes(id));
    return { held: docId ? this.held(docId) : null };
  };

  claim = async (docId: string) => {
    if (!this.isUp) return null;
    if (!this.queue.includes(docId)) return { ok: false as const, why: 'unknown' as const };
    return { ok: true as const, ...this.held(docId) };
  };

  send = async (docId: string, _token: string, events: ReviewEvent[]): Promise<SendResult> => {
    if (!this.isUp) return { kind: 'unreachable' };
    if (this.refuseWith) {
      const words = this.refuseWith;
      return { kind: 'saved', events: this.events.get(docId) ?? [], refused: events.map(({ id }) => ({ id, words })) };
    }
    const all = [...(this.events.get(docId) ?? []), ...events];
    this.events.set(docId, all);
    if (events.some((event) => event.type === 'approve')) {
      this.queue = this.queue.filter((id) => id !== docId);
    }
    return { kind: 'saved', events: all, refused: [] };
  };

  heartbeat = async () => ({ expiresAt: 'later' });

  secondOpinion = async (_docId: string, _token: string, field: string) => {
    if (!this.isUp) return null;
    const said = { model: 'a-model', source: 'recorded' as const, value: '45,500', line: 'TOTAL 45,500' };
    return { ok: true as const, opinion: { field, ...said, readable: true, by: 'ann', at: '' } };
  };

  release = async (docId: string) => {
    this.released.push(docId);
    return true;
  };
}

let api: FakeApi;
let session: DeskSession;

function open(storage = memoryStorage()): DeskSession {
  return new DeskSession({
    reviewer: 'ann',
    api,
    storage,
    wait: () => new Promise((resolve) => setTimeout(resolve, 1)),
  });
}

const docId = (): string | undefined => session.getSnapshot().current?.document.docId;

function settleTotal(value: string): void {
  const { current } = session.getSnapshot();
  if (!current) throw new Error('No document is open.');
  session.change(settleChange(current.state, 'total', value, { how: 'typed' }));
}

beforeEach(async () => {
  api = new FakeApi();
  session = open();
  await session.start(null);
  await vi.waitFor(() => expect(docId()).toBe('a'));
});

describe('the flow', () => {
  test('approving shows the next document in the same moment', () => {
    settleTotal('45,500');
    expect(session.approve([])).toBeNull();
    expect(docId()).toBe('b');
    expect(session.getSnapshot()).toMatchObject({ lastApproved: 'a', approvedCount: 1 });
  });

  test('an open value stops the approval', () => {
    expect(session.approve([])).toBe('Total needs a decision first.');
    expect(docId()).toBe('a');
  });

  test('the queue ends with "empty", and undo still works there', async () => {
    for (const id of ['a', 'b', 'c']) {
      await vi.waitFor(() => expect(docId()).toBe(id));
      settleTotal('45,500');
      session.approve([]);
    }
    await vi.waitFor(() => expect(session.getSnapshot().phase).toBe('empty'));
    expect(session.undo()).toBe('approval');
    expect(docId()).toBe('c');
  });

  test('skipping gives the document back and does not offer it again at once', async () => {
    session.skip();
    expect(docId()).toBe('b');
    await vi.waitFor(() => expect(api.released).toEqual(['a']));
  });

  test('leaving gives back everything that is held', async () => {
    await vi.waitFor(async () => {
      await session.stop();
      expect([...api.released].sort()).toEqual(['a', 'b']);
    });
  });
});

describe('undo', () => {
  test('takes back changes first, then the last approval', () => {
    settleTotal('45,500');
    session.approve([]);
    settleTotal('1');
    expect(session.undo()).toBe('change');
    expect(docId()).toBe('b');
    expect(session.undo()).toBe('approval');
    expect(docId()).toBe('a');
    expect(session.getSnapshot().current?.state.approval).toBeNull();
    expect(session.undo()).toBe('change');
    expect(session.undo()).toBeNull();
  });

  test('the document that was open comes next again', () => {
    settleTotal('45,500');
    session.approve([]);
    session.undo();
    session.approve([]);
    expect(docId()).toBe('b');
  });
});

describe('when the server is away', () => {
  test('work goes on with the document that was loaded in advance', async () => {
    api.isUp = false;
    settleTotal('45,500');
    session.approve([]);
    expect(docId()).toBe('b');
    settleTotal('45,000');
    await vi.waitFor(() => expect(session.getSnapshot().outbox).toMatchObject({ pending: 3, isOffline: true }));

    api.isUp = true;
    session.connectionIsBack();
    await vi.waitFor(() => expect(session.getSnapshot().outbox.pending).toBe(0));
    expect(api.events.get('a')?.map((event) => event.type)).toEqual(['settle', 'approve']);
    expect(api.events.get('b')?.map((event) => event.type)).toEqual(['settle']);
  });

  test('a new page brings back changes that were never sent', async () => {
    const storage = memoryStorage();
    session = open(storage);
    await session.start('a');
    api.isUp = false;
    settleTotal('45,000');

    const again = open(storage);
    api.isUp = true;
    await again.start('a');
    const { current } = again.getSnapshot();
    expect(current && valueOf(current.state, 'total')).toBe('45,000');
  });
});

test('an approval that the server refuses comes back to the desk with the reason', async () => {
  settleTotal('45,500');
  await vi.waitFor(() => expect(session.getSnapshot().outbox.pending).toBe(0));
  api.refuseWith = 'Somebody added an item.';
  session.approve([]);
  await vi.waitFor(() =>
    expect(session.getSnapshot().notice).toBe('a was not saved as you left it. Somebody added an item.'),
  );
  session.skip();
  expect(docId()).toBe('a');
});

describe('a second opinion', () => {
  test('is put beside the value and does not change it', async () => {
    expect(await session.askSecondOpinion('total')).toBeNull();
    const { current, asking } = session.getSnapshot();
    expect(asking).toBeNull();
    expect(current?.document.opinions).toMatchObject([{ field: 'total', value: '45,500' }]);
    expect(current && valueOf(current.state, 'total')).toBe('46,500');
    expect(current?.local).toEqual([]);
  });

  test('that does not come is no reason to stop', async () => {
    api.isUp = false;
    expect(await session.askSecondOpinion('total')).toMatch(/go on without it/);
    expect(session.getSnapshot().asking).toBeNull();
  });
});
