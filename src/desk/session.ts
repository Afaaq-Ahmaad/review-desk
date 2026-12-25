import {
  refuse,
  replay,
  type ReviewChange,
  type ReviewEvent,
  type ReviewState,
} from '@/core/review';
import type { Claim, DocumentView } from '@/server/documents';
import type { DeskApi, Held } from './api';
import { Outbox, type LostWork, type OutboxOptions, type OutboxStatus } from './outbox';

/**
 * One person working through the queue: the document on the screen, the next one already loaded,
 * and the ones just approved. No React in here, so that the rules can be tested without a page.
 *
 * Every change shows at once and is sent in the background. What the screen shows is always the
 * events the server has confirmed, followed by the ones it has not answered yet.
 */

export interface OpenDocument {
  document: DocumentView;
  claim: Claim;
  /** Made here, not yet confirmed by the server. */
  local: ReviewEvent[];
  state: ReviewState;
}

export type Blocked =
  | { why: 'held'; docId: string; by: string }
  | { why: 'approved' | 'passed' | 'unknown'; docId: string };

export interface DeskSnapshot {
  phase: 'opening' | 'reviewing' | 'empty' | 'blocked';
  current: OpenDocument | null;
  blocked: Blocked | null;
  /** The document approved last, which `undo` would bring back. */
  lastApproved: string | null;
  approvedCount: number;
  outbox: OutboxStatus;
  /** The field a model is reading at the moment. */
  asking: { docId: string; field: string } | null;
  /** Something the person should know, that is not about what they just did. */
  notice: string | null;
}

export interface DeskOptions {
  reviewer: string;
  api: DeskApi;
  storage: OutboxOptions['storage'];
  makeId?: () => string;
  now?: () => Date;
  wait?: (milliseconds: number) => Promise<void>;
}

const LOADED_AHEAD = 1;
const REMEMBERED = 20;
const HEARTBEAT_MS = 60_000;

export class DeskSession {
  private readonly options: DeskOptions;
  private readonly outbox: Outbox;
  private readonly listeners = new Set<() => void>();
  private snapshot: DeskSnapshot;
  private ahead: OpenDocument[] = [];
  private behind: OpenDocument[] = [];
  private loading: Promise<void> | null = null;
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private isStopped = false;

  constructor(options: DeskOptions) {
    this.options = options;
    this.outbox = new Outbox({
      storage: options.storage,
      send: options.api.send,
      onSaved: this.onSaved,
      onRefused: this.onRefused,
      onLost: this.onLost,
      ...(options.wait ? { wait: options.wait } : {}),
    });
    this.snapshot = {
      phase: 'opening',
      current: null,
      blocked: null,
      lastApproved: null,
      approvedCount: 0,
      outbox: this.outbox.getStatus(),
      asking: null,
      notice: null,
    };
    this.outbox.subscribe(() => this.update({ outbox: this.outbox.getStatus() }));
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): DeskSnapshot => this.snapshot;

  /** Opens one document, or the most useful one when no id is given. */
  async start(docId: string | null): Promise<void> {
    this.isStopped = false;
    this.heartbeat ??= setInterval(() => void this.sendHeartbeats(), HEARTBEAT_MS);
    // Changes left over from the last visit go first, so that the claim brings them back.
    if (this.outbox.getStatus().pending > 0) {
      await Promise.race([this.outbox.flush(), this.wait(1500)]);
    }
    if (docId === null) await this.loadNext();
    else await this.openDocument(docId);
  }

  /** Gives back what is held. Waits for unsent changes first, because they need the claim. */
  async stop(): Promise<void> {
    this.isStopped = true;
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = null;
    const held = [this.snapshot.current, ...this.ahead].filter((one) => one !== null);
    this.ahead = [];
    if (this.outbox.getStatus().isOffline) return;
    await this.outbox.flush();
    if (!this.isStopped) return;
    await Promise.all(
      held.map((one) => this.options.api.release(one.document.docId, one.claim.token, 'released')),
    );
  }

  connectionIsBack(): void {
    void this.outbox.flush();
  }

  /** Makes a change, or says in words why it cannot be made. */
  change(change: ReviewChange): string | null {
    const { current } = this.snapshot;
    if (!current) return 'There is no document open.';
    const refusal = refuse(current.state, change);
    if (refusal !== null) return refusal;
    this.update({ current: this.record(current, change), notice: null });
    return null;
  }

  /** Approves and shows the next document at once; saving goes on in the background. */
  approve(failedChecks: string[]): string | null {
    const { current, approvedCount } = this.snapshot;
    if (!current) return 'There is no document open.';
    const change: ReviewChange = { type: 'approve', failedChecks };
    const refusal = refuse(current.state, change);
    if (refusal !== null) return refusal;

    this.behind = [...this.behind, this.record(current, change)].slice(-REMEMBERED);
    this.update({
      approvedCount: approvedCount + 1,
      lastApproved: current.document.docId,
      notice: null,
    });
    this.showNext();
    return null;
  }

  /** Takes back the last change; with none left in this document, the last approval. */
  undo(): 'change' | 'approval' | null {
    const { current, approvedCount } = this.snapshot;
    const mine = current?.state.undoable.findLast((event) => event.by === this.options.reviewer);
    if (current && mine) {
      this.change({ type: 'undo', target: mine.id });
      return 'change';
    }
    const previous = this.behind.at(-1);
    if (!previous?.state.approval) return null;

    this.behind = this.behind.slice(0, -1);
    if (current) this.ahead = [current, ...this.ahead];
    const target = previous.state.approval.eventId;
    this.show(this.record(previous, { type: 'reopen', target }));
    this.update({
      approvedCount: Math.max(0, approvedCount - 1),
      lastApproved: this.behind.at(-1)?.document.docId ?? null,
    });
    return 'approval';
  }

  /** Leaves this document for later, or for somebody else. */
  skip(): void {
    const { current } = this.snapshot;
    if (!current) return;
    const { docId } = current.document;
    void this.outbox
      .flush()
      .then(() => this.options.api.release(docId, current.claim.token, 'skipped'));
    this.showNext(docId);
  }

  /**
   * Asks a model about one field. The answer is put beside the others and decides nothing. The
   * person can go on in the meantime. Returns why there is no answer, in words, or null.
   */
  async askSecondOpinion(field: string): Promise<string | null> {
    const { current, asking } = this.snapshot;
    if (!current || asking) return null;
    const { docId } = current.document;
    this.update({ asking: { docId, field } });
    const answer = await this.options.api.secondOpinion(docId, current.claim.token, field);
    this.update({ asking: null });
    if (!answer) return 'No second opinion came back. Try again, or go on without it.';
    if (!answer.ok) return answer.words;
    const { opinion } = answer;
    this.edit(docId, (one) => {
      const others = one.document.opinions.filter((other) => other.field !== field);
      return { ...one, document: { ...one.document, opinions: [...others, opinion] } };
    });
    return null;
  }

  dismissLost(docId: string): void {
    this.outbox.dismissLost(docId);
  }

  private async openDocument(docId: string): Promise<void> {
    const result = await this.untilReached(() => this.options.api.claim(docId));
    if (!result || this.isStopped) return;
    if (result.ok) {
      this.show(this.toOpen(result));
      void this.topUp();
      return;
    }
    const blocked: Blocked =
      result.why === 'held' ? { why: 'held', docId, by: result.by } : { why: result.why, docId };
    this.update({ phase: 'blocked', blocked, current: null });
  }

  private showNext(except?: string): void {
    const next = this.ahead.shift();
    if (next) {
      this.show(next);
      void this.topUp(except);
      return;
    }
    this.update({ phase: 'opening', current: null });
    void this.loadNext(except);
  }

  private async loadNext(except?: string): Promise<void> {
    await this.loading;
    if (this.snapshot.current || this.isStopped) return;
    const next = this.ahead.shift();
    if (next) return this.show(next);

    const answer = await this.untilReached(() => this.options.api.claimNext(this.known(except)));
    if (!answer || this.isStopped) return;
    if (answer.held) {
      this.show(this.toOpen(answer.held));
      void this.topUp(except);
    } else {
      this.update({ phase: 'empty', current: null, blocked: null });
    }
  }

  /** Loads the following document while the person is still busy with this one. */
  private topUp(except?: string): Promise<void> {
    this.loading ??= (async () => {
      while (this.ahead.length < LOADED_AHEAD && !this.isStopped) {
        const answer = await this.options.api.claimNext(this.known(except));
        if (!answer?.held) return;
        const next = this.toOpen(answer.held);
        this.ahead.push(next);
        loadImage(next.document.image.url);
      }
    })().finally(() => {
      this.loading = null;
    });
    return this.loading;
  }

  /** The approval of a document may still be on its way, so the server must not offer it again. */
  private known(except?: string): string[] {
    const open = [this.snapshot.current, ...this.ahead, ...this.behind];
    const ids = open.flatMap((one) => (one ? [one.document.docId] : []));
    return except ? [...ids, except] : ids;
  }

  private show(next: OpenDocument): void {
    this.update({ phase: 'reviewing', current: next, blocked: null });
  }

  private toOpen({ document, claim }: Held): OpenDocument {
    return build({ document, claim, local: this.outbox.eventsFor(document.docId) });
  }

  private record(target: OpenDocument, change: ReviewChange): OpenDocument {
    const event = {
      ...change,
      id: this.options.makeId?.() ?? crypto.randomUUID(),
      at: (this.options.now?.() ?? new Date()).toISOString(),
      by: this.options.reviewer,
    } as ReviewEvent;
    const { docId } = target.document;
    const next = build({ ...target, local: [...target.local, event] });
    this.outbox.add({ docId, token: target.claim.token, event });
    return next;
  }

  private onSaved = (docId: string, events: ReviewEvent[]): void => {
    const saved = new Set(events.map((event) => event.id));
    this.edit(docId, (one) =>
      build({
        ...one,
        document: { ...one.document, events },
        local: one.local.filter((event) => !saved.has(event.id)),
      }),
    );
  };

  private onRefused = (docId: string, eventIds: string[], words: string): void => {
    this.edit(docId, (one) =>
      build({ ...one, local: one.local.filter((event) => !eventIds.includes(event.id)) }),
    );
    const refusedApproval = this.behind.find(
      (one) => one.document.docId === docId && !one.state.approval,
    );
    if (refusedApproval) {
      this.behind = this.behind.filter((one) => one !== refusedApproval);
      this.ahead = [refusedApproval, ...this.ahead];
    }
    this.update({ notice: `${docId} was not saved as you left it. ${words}` });
  };

  private onLost = ({ docId, by }: LostWork): void => {
    this.ahead = this.ahead.filter((one) => one.document.docId !== docId);
    this.behind = this.behind.filter((one) => one.document.docId !== docId);
    if (this.snapshot.current?.document.docId === docId) this.giveUp(docId, by);
  };

  private giveUp(docId: string, by: string | null): void {
    this.update({
      phase: 'blocked',
      current: null,
      blocked: by ? { why: 'held', docId, by } : { why: 'unknown', docId },
    });
  }

  private async sendHeartbeats(): Promise<void> {
    const { current } = this.snapshot;
    for (const one of [...(current ? [current] : []), ...this.ahead]) {
      const { docId } = one.document;
      const answer = await this.options.api.heartbeat(docId, one.claim.token);
      if (!answer || answer.expiresAt !== null) continue;
      this.ahead = this.ahead.filter((other) => other.document.docId !== docId);
      if (this.snapshot.current?.document.docId === docId) this.giveUp(docId, 'somebody else');
    }
  }

  private edit(docId: string, change: (one: OpenDocument) => OpenDocument): void {
    const apply = (one: OpenDocument): OpenDocument =>
      one.document.docId === docId ? change(one) : one;
    this.ahead = this.ahead.map(apply);
    this.behind = this.behind.map(apply);
    const { current } = this.snapshot;
    if (current) this.update({ current: apply(current) });
  }

  /** Tries until the server answers. Only used where there is nothing else to show. */
  private async untilReached<Answer>(ask: () => Promise<Answer | null>): Promise<Answer | null> {
    for (let delay = 500; !this.isStopped; delay = Math.min(delay * 2, 8000)) {
      const answer = await ask();
      if (answer !== null) {
        if (this.snapshot.notice === UNREACHABLE) this.update({ notice: null });
        return answer;
      }
      this.update({ notice: UNREACHABLE });
      await this.wait(delay);
    }
    return null;
  }

  private wait(milliseconds: number): Promise<void> {
    return this.options.wait?.(milliseconds) ?? new Promise((done) => setTimeout(done, milliseconds));
  }

  private update(change: Partial<DeskSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...change };
    for (const listener of this.listeners) listener();
  }
}

const UNREACHABLE = 'The server does not answer. Trying again.';

function build(parts: Omit<OpenDocument, 'state'>): OpenDocument {
  const confirmed = new Set(parts.document.events.map((event) => event.id));
  const local = parts.local.filter((event) => !confirmed.has(event.id));
  const state = replay(parts.document.subject, [...parts.document.events, ...local]);
  return { ...parts, local, state };
}

function loadImage(url: string): void {
  if (typeof Image === 'undefined') return;
  const image = new Image();
  image.src = url;
  void image.decode().catch(() => {});
}
