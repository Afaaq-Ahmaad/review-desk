import { beforeEach, expect, test, vi } from 'vitest';
import type { ReviewEvent } from '@/core/review';
import { Outbox, type LostWork, type SendResult } from '@/desk/outbox';
import { event } from '../helpers';

/** localStorage, without a browser. */
function memoryStorage(): Storage {
  const items = new Map<string, string>();
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
    removeItem: (key) => void items.delete(key),
    clear: () => items.clear(),
    key: (index) => [...items.keys()][index] ?? null,
    get length() {
      return items.size;
    },
  };
}

/** A server that remembers what it got, and can be switched off or lose its answers. */
class FakeServer {
  events: ReviewEvent[] = [];
  mode: 'up' | 'down' | 'answers get lost' | 'given away' = 'up';
  calls = 0;

  send = async (_docId: string, _token: string, events: ReviewEvent[]): Promise<SendResult> => {
    this.calls += 1;
    if (this.mode === 'down') return { kind: 'unreachable' };
    if (this.mode === 'given away') return { kind: 'lost', by: 'bob' };
    const known = new Set(this.events.map((one) => one.id));
    this.events.push(...events.filter((one) => !known.has(one.id)));
    if (this.mode === 'answers get lost') return { kind: 'unreachable' };
    return { kind: 'saved', events: this.events, refused: [] };
  };
}

let storage: Storage;
let server: FakeServer;
let lost: LostWork[];

function open(): Outbox {
  return new Outbox({
    storage,
    send: server.send,
    onSaved: () => {},
    onRefused: () => {},
    onLost: (work) => lost.push(work),
    wait: () => new Promise((resolve) => setTimeout(resolve, 1)),
  });
}

const settle = (value: string): ReviewEvent =>
  event({ type: 'settle', field: 'total', before: null, after: value, via: { how: 'typed' } });
const entry = (one: ReviewEvent, docId = 'a') => ({ docId, token: 'token', event: one });

beforeEach(() => {
  storage = memoryStorage();
  server = new FakeServer();
  lost = [];
});

test('a change is sent, and forgotten once the server has it', async () => {
  const outbox = open();
  outbox.add(entry(settle('1')));
  expect(outbox.getStatus().pending).toBe(1);
  await outbox.flush();
  expect(server.events).toHaveLength(1);
  expect(outbox.getStatus()).toEqual({ pending: 0, isOffline: false, lost: [] });
  expect(storage.length).toBe(0);
});

test('without a connection the changes wait, and arrive in the order they were made', async () => {
  server.mode = 'down';
  const outbox = open();
  const changes = ['1', '2', '3'].map(settle);
  for (const change of changes) outbox.add(entry(change));
  await vi.waitFor(() => expect(outbox.getStatus()).toMatchObject({ pending: 3, isOffline: true }));

  server.mode = 'up';
  await outbox.flush();
  expect(server.events).toEqual(changes);
  expect(outbox.getStatus()).toMatchObject({ pending: 0, isOffline: false });
});

test('a new page finds what the closed page could not send', async () => {
  server.mode = 'down';
  const change = settle('1');
  const closed = open();
  closed.add(entry(change));
  await vi.waitFor(() => expect(closed.getStatus().isOffline).toBe(true));

  const reopened = open();
  expect(reopened.eventsFor('a')).toEqual([change]);
  expect(reopened.eventsFor('b')).toEqual([]);
  server.mode = 'up';
  await reopened.flush();
  expect(server.events).toEqual([change]);
});

test('a lost answer leads to a second try, not to a second change', async () => {
  server.mode = 'answers get lost';
  const outbox = open();
  outbox.add(entry(settle('1')));
  await vi.waitFor(() => expect(server.calls).toBeGreaterThan(1));
  server.mode = 'up';
  await outbox.flush();
  expect(server.events).toHaveLength(1);
});

test('changes for two documents are sent apart, and in order', async () => {
  server.mode = 'down';
  const outbox = open();
  const [first, second, third] = [settle('1'), settle('2'), settle('3')];
  outbox.add(entry(first));
  outbox.add(entry(second, 'b'));
  outbox.add(entry(third));
  const batches: string[][] = [];
  const original = server.send;
  server.send = async (docId, token, events) => {
    batches.push([docId, ...events.map((one) => one.id)]);
    return original(docId, token, events);
  };
  server.mode = 'up';
  const again = open();
  await again.flush();
  expect(batches).toEqual([
    ['a', first.id],
    ['b', second.id],
    ['a', third.id],
  ]);
  await outbox.flush();
});

test('when the document went to somebody else, the changes are kept to look at', async () => {
  server.mode = 'given away';
  const change = settle('1');
  const outbox = open();
  outbox.add(entry(change));
  await outbox.flush();
  expect(lost).toEqual([{ docId: 'a', by: 'bob', events: [change] }]);
  expect(outbox.getStatus().pending).toBe(0);

  const reopened = open();
  expect(reopened.getStatus().lost).toEqual(lost);
  reopened.dismissLost('a');
  expect(reopened.getStatus().lost).toEqual([]);
  expect(storage.length).toBe(0);
});
