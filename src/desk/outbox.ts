import type { ReviewEvent } from '@/core/review';

/**
 * Changes on their way to the server.
 *
 * A change is written to the browser's storage before it is sent, and removed only when the
 * server has answered that it has it. So a refresh, a closed tab or a dropped connection leaves
 * it here, and it is sent when the page is open and connected again. The server knows each change
 * by its id, so sending one twice does no harm.
 */

export interface OutboxEntry {
  docId: string;
  token: string;
  event: ReviewEvent;
}

export type SendResult =
  | { kind: 'saved'; events: ReviewEvent[]; refused: { id: string; words: string }[] }
  | { kind: 'lost'; by: string | null }
  | { kind: 'refused'; words: string }
  | { kind: 'unreachable' };

export interface LostWork {
  docId: string;
  by: string | null;
  events: ReviewEvent[];
}

export interface OutboxStatus {
  /** How many changes the server does not have yet. */
  pending: number;
  /** True after a try that did not reach the server, until one does. */
  isOffline: boolean;
  lost: LostWork[];
}

export interface OutboxOptions {
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;
  send: (docId: string, token: string, events: ReviewEvent[]) => Promise<SendResult>;
  onSaved: (docId: string, events: ReviewEvent[]) => void;
  onRefused: (docId: string, eventIds: string[], words: string) => void;
  onLost: (work: LostWork) => void;
  /** For tests. */
  wait?: (milliseconds: number) => Promise<void>;
}

const ENTRY = 'review-desk:outbox:';
const LOST = 'review-desk:lost:';
const RETRY_FROM = 500;
const RETRY_UP_TO = 15_000;

export class Outbox {
  private readonly options: OutboxOptions;
  private readonly listeners = new Set<() => void>();
  private status: OutboxStatus;
  private counter = 0;
  private sending: Promise<void> | null = null;
  private wake: (() => void) | null = null;

  constructor(options: OutboxOptions) {
    this.options = options;
    this.status = { pending: this.entries().length, isOffline: false, lost: this.readLost() };
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getStatus = (): OutboxStatus => this.status;

  add(entry: OutboxEntry): void {
    this.counter += 1;
    // Sorting the keys gives the order in which the changes were made.
    const order = `${String(Date.now()).padStart(15, '0')}.${String(this.counter).padStart(6, '0')}`;
    this.options.storage.setItem(`${ENTRY}${order}.${entry.event.id}`, JSON.stringify(entry));
    this.update({});
    void this.flush();
  }

  eventsFor(docId: string): ReviewEvent[] {
    return this.entries()
      .filter(({ entry }) => entry.docId === docId)
      .map(({ entry }) => entry.event);
  }

  /** Sends everything that waits. Calls that come in meanwhile join the one that is running. */
  flush(): Promise<void> {
    this.wake?.();
    this.sending ??= this.run().finally(() => {
      this.sending = null;
    });
    return this.sending;
  }

  dismissLost(docId: string): void {
    this.options.storage.removeItem(`${LOST}${docId}`);
    this.update({ lost: this.readLost() });
  }

  private async run(): Promise<void> {
    let delay = RETRY_FROM;
    for (let batch = this.nextBatch(); batch.length > 0; batch = this.nextBatch()) {
      const { docId, token } = (batch[0] as StoredEntry).entry;
      const events = batch.map(({ entry }) => entry.event);
      const result = await this.options.send(docId, token, events);

      if (result.kind === 'unreachable') {
        this.update({ isOffline: true });
        await this.pause(delay);
        delay = Math.min(delay * 2, RETRY_UP_TO);
        continue;
      }
      delay = RETRY_FROM;
      if (result.kind === 'lost') this.keepLost({ docId, by: result.by, events });
      for (const { key } of batch) this.options.storage.removeItem(key);
      this.update({ isOffline: false, lost: this.readLost() });

      if (result.kind === 'saved') {
        this.options.onSaved(docId, result.events);
        for (const { id, words } of result.refused) this.options.onRefused(docId, [id], words);
      }
      if (result.kind === 'refused') {
        this.options.onRefused(docId, events.map((event) => event.id), result.words);
      }
      if (result.kind === 'lost') this.options.onLost({ docId, by: result.by, events });
    }
  }

  /** The oldest changes that belong to the same document, so that the order never changes. */
  private nextBatch(): StoredEntry[] {
    const entries = this.entries();
    const first = entries[0];
    if (!first) return [];
    const end = entries.findIndex(
      ({ entry }) => entry.docId !== first.entry.docId || entry.token !== first.entry.token,
    );
    return end === -1 ? entries : entries.slice(0, end);
  }

  private entries(): StoredEntry[] {
    return this.keys(ENTRY).flatMap((key) => {
      const entry = parse<OutboxEntry>(this.options.storage.getItem(key));
      return entry ? [{ key, entry }] : [];
    });
  }

  private keys(prefix: string): string[] {
    const { storage } = this.options;
    const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index));
    return keys.filter((key): key is string => key?.startsWith(prefix) ?? false).sort();
  }

  /** Changes that came too late are not thrown away: the person gets to see what they were. */
  private keepLost(work: LostWork): void {
    const key = `${LOST}${work.docId}`;
    const before = parse<LostWork>(this.options.storage.getItem(key));
    const events = [...(before?.events ?? []), ...work.events];
    this.options.storage.setItem(key, JSON.stringify({ ...work, events }));
  }

  private readLost(): LostWork[] {
    return this.keys(LOST).flatMap((key) => {
      const work = parse<LostWork>(this.options.storage.getItem(key));
      return work ? [work] : [];
    });
  }

  private pause(milliseconds: number): Promise<void> {
    const wait = this.options.wait ?? ((ms) => new Promise((done) => setTimeout(done, ms)));
    const woken = new Promise<void>((resolve) => {
      this.wake = resolve;
    });
    return Promise.race([wait(milliseconds), woken]).finally(() => {
      this.wake = null;
    });
  }

  private update(change: Partial<OutboxStatus>): void {
    this.status = { ...this.status, ...change, pending: this.entries().length };
    for (const listener of this.listeners) listener();
  }
}

interface StoredEntry {
  key: string;
  entry: OutboxEntry;
}

function parse<Value>(text: string | null): Value | null {
  if (text === null) return null;
  try {
    return JSON.parse(text) as Value;
  } catch {
    return null;
  }
}
