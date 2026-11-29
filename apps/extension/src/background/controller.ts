import type {
  HostReply,
  HostRequest,
  PopupReply,
  PopupRequest,
  UnlockedState,
} from "../shared/protocol";
import { isUnlockedState } from "../shared/protocol";

export const AUTO_LOCK_ALARM = "passmgr-auto-lock";
const STATE_KEY = "unlocked";

/** The extension APIs the background uses (`chrome.storage.session`, `chrome.alarms`). */
export type BackgroundApi = {
  session: {
    get(key: string): Promise<Record<string, unknown>>;
    set(items: Record<string, unknown>): Promise<void>;
    remove(key: string): Promise<void>;
  };
  alarms: {
    create(name: string, info: { when: number }): Promise<void> | void;
    clear(name: string): Promise<unknown>;
  };
  now(): number;
};

/** Where the vault runs: Chrome's offscreen document, or Firefox's event page itself. */
export type HostLink = {
  /** False once the host is gone (never started, or closed): it starts locked. */
  running(): Promise<boolean>;
  start(): Promise<void>;
  call(request: HostRequest): Promise<HostReply>;
};

type Stored = { unlocked: UnlockedState; lockAt: number };

function isStored(value: unknown): value is Stored {
  const v = value as Partial<Stored> | undefined;
  return typeof v?.lockAt === "number" && isUnlockedState(v.unlocked);
}

export type Background = ReturnType<typeof createBackground>;

/**
 * The background's state: the unlocked vault lives in the host's memory and, so a host or a
 * background that was stopped can come back unlocked, in `storage.session` (memory only, gone with
 * the browser). Locks `autoLockMs` after the popup was last used. See apps/extension/CLAUDE.md.
 */
export function createBackground(api: BackgroundApi, host: HostLink, autoLockMs: number) {
  // One at a time: a lock must not interleave with an unlock writing its state.
  let queue: Promise<unknown> = Promise.resolve();
  function serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = queue.then(fn, fn);
    queue = run.catch(() => undefined);
    return run;
  }

  // The host's last report the stored state covers: a report up to it was overtaken by a reply.
  let seenSeq = 0;
  function seen(reply: HostReply) {
    seenSeq = Math.max(seenSeq, reply.seq);
  }

  async function read(): Promise<Stored | null> {
    const { [STATE_KEY]: value } = await api.session.get(STATE_KEY);
    return isStored(value) ? value : null;
  }

  async function store(unlocked: UnlockedState, lockAt: number) {
    await api.session.set({ [STATE_KEY]: { unlocked, lockAt } satisfies Stored });
    await api.alarms.create(AUTO_LOCK_ALARM, { when: lockAt });
  }

  async function forget() {
    await api.session.remove(STATE_KEY);
    await api.alarms.clear(AUTO_LOCK_ALARM);
  }

  async function keep(unlocked: UnlockedState | null) {
    if (unlocked) await store(unlocked, api.now() + autoLockMs);
    else await forget();
  }

  /** A host that starts fresh is locked: it reopens the vault kept in `storage.session`. */
  async function readyHost() {
    if (await host.running()) return;
    await host.start();
    // A new host counts its reports from 1 again.
    seenSeq = 0;
    const stored = await read();
    if (!stored) return;
    const reply = await host.call({ type: "restore", unlocked: stored.unlocked });
    seen(reply);
    if (reply.unlocked) await store(reply.unlocked, stored.lockAt);
    else await forget();
  }

  async function lock() {
    await forget();
    if (await host.running()) seen(await host.call({ type: "lock" }));
  }

  async function lockIfDue() {
    const stored = await read();
    if (stored && stored.lockAt <= api.now()) await lock();
  }

  async function handlePopup(request: PopupRequest): Promise<PopupReply> {
    return await serial(async () => {
      // A missed alarm (the browser slept) must not leave the vault open.
      await lockIfDue();
      if (request.type === "lock") await lock();
      await readyHost();
      const reply = await host.call(request.type === "lock" ? { type: "status" } : request);
      seen(reply);
      // Every popup request is activity: it restarts the auto-lock timer.
      await keep(reply.unlocked);
      return reply.error ? { status: reply.status, error: reply.error } : { status: reply.status };
    });
  }

  /** The host's own changes (server session attached or dropped, signed out elsewhere). */
  async function hostChanged(unlocked: UnlockedState | null, seq: number) {
    await serial(async () => {
      // Sent before a reply this background already kept (e.g. the lock that opens a sign-in).
      if (seq <= seenSeq) return;
      seenSeq = seq;
      if (!unlocked) return await forget();
      const stored = await read();
      // Locked meanwhile: a late change must not bring the state back.
      if (stored) await store(unlocked, stored.lockAt);
    });
  }

  async function alarm(name: string) {
    if (name !== AUTO_LOCK_ALARM) return;
    await serial(async () => {
      const stored = await read();
      if (!stored || stored.lockAt <= api.now()) await lock();
    });
  }

  /** A browser start: `storage.session` is empty already; nothing of a previous run stays. */
  async function startup() {
    await serial(forget);
  }

  return { handlePopup, hostChanged, alarm, startup };
}
