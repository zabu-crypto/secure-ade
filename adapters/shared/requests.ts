// Host protocol v2 pairing (docs/host-protocol-v2.md "Versioning and compatibility", "Pairing"): an adapter's
// requests to the core, each answered by exactly one `reply` or withdrawn by one `cancel`, and the core's commands,
// each answered by exactly one `reply`: in the order they arrive, an interrupt at once (step 5 D16). No imports:
// tests load it directly.

type Pending = { resolve: (r: Record<string, unknown>) => void; kind: string };

/** How a request ends when the core does not answer it: what the caller gets instead. */
export type RequestOpts = {
  /** The runtime gave up on the call (an aborted signal): `cancel` goes to the core, the caller gets `onAbort()`. */
  signal?: AbortSignal;
  onAbort?: () => Record<string, unknown>;
  /** No answer within `waitMs`: the request is withdrawn (`cancel`), the caller gets `onTimeout()`. */
  waitMs?: number;
  onTimeout?: () => Record<string, unknown>;
};

/** The adapter's side of the pairing rules. `write` sends one message to the core. */
export class Peer {
  private next = 0;
  private pending = new Map<string, Pending>();
  private lane: Promise<void> = Promise.resolve();
  private readonly write: (msg: object) => void;
  /** Characters of an error text a failed command sends back. */
  private readonly errorChars: number;

  constructor(write: (msg: object) => void, errorChars: number) {
    this.write = write;
    this.errorChars = errorChars;
  }

  /** Sends `{type: "request", id, kind, ...fields}` and resolves with the core's reply (its fields but `type` and
   *  `id`). Ids are unique within the task. */
  request(kind: string, fields: object, opts: RequestOpts = {}): Promise<Record<string, unknown>> {
    const id = `r-${++this.next}`;
    return new Promise((resolve) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const give_up = (value: Record<string, unknown>) => {
        if (!this.pending.delete(id)) return;
        if (timer) clearTimeout(timer);
        this.write({ type: 'cancel', id });
        resolve(value);
      };
      this.pending.set(id, {
        kind,
        resolve: (r) => {
          if (timer) clearTimeout(timer);
          resolve(r);
        },
      });
      if (opts.signal && opts.onAbort) {
        const onAbort = opts.onAbort;
        opts.signal.addEventListener('abort', () => give_up(onAbort()), { once: true });
      }
      if (opts.waitMs !== undefined && opts.onTimeout) {
        const onTimeout = opts.onTimeout;
        timer = setTimeout(() => give_up(onTimeout()), opts.waitMs);
      }
      this.write({ type: 'request', id, kind, ...fields });
    });
  }

  /** A `reply` from the core: true when it answered a request that waits (else it answered a command of the core's,
   *  or came late and is ignored). */
  reply(msg: { id?: unknown } & Record<string, unknown>): boolean {
    const p = typeof msg.id === 'string' ? this.pending.get(msg.id) : undefined;
    if (!p || typeof msg.id !== 'string') return false;
    this.pending.delete(msg.id);
    const { type: _type, id: _id, ...fields } = msg;
    p.resolve(fields);
    return true;
  }

  /** The task ends: every request that waits gets `value(kind)` here, and nothing goes to the core. */
  settleAll(value: (kind: string) => Record<string, unknown>): void {
    for (const [id, p] of this.pending) {
      this.pending.delete(id);
      p.resolve(value(p.kind));
    }
  }

  /** One command of the core: run by `run`, answered with one `reply` (its data, or its error text). The commands
   *  run one at a time in the order they arrive; `urgent` ones (an interrupt) do not wait for them. */
  command(id: string, urgent: boolean, run: () => Promise<object | undefined>): void {
    const answer = (): Promise<void> =>
      run().then(
        (data) => void this.write({ type: 'reply', id, ok: true, ...(data === undefined ? {} : { data }) }),
        (e) => void this.write({ type: 'reply', id, ok: false, error: String(e?.message ?? e).slice(0, this.errorChars) }),
      );
    if (urgent) void answer();
    else this.lane = this.lane.then(answer);
  }
}
