import type {
  HostReply,
  HostRequest,
  PopupReply,
  PopupRequest,
  UnlockedState,
} from "../shared/protocol";
import { isUnlockedState } from "../shared/protocol";

export const AUTO_LOCK_ALARM = "passmgr-auto-lock";
export const CLIPBOARD_CLEAR_ALARM = "passmgr-clipboard-clear";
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
    get(name: string): Promise<unknown>;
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

/** The host's reply without the unlocked state, which never leaves the background. */
function popupReply({ status, error, logins, credentials, totp }: HostReply): PopupReply {
  return {
    status,
    ...(error && { error }),
    ...(logins && { logins }),
    ...(credentials && { credentials }),
    ...(totp && { totp }),
  };
}

/** A request that puts a secret on the clipboard: a password or a TOTP code from the host, or a generated password. */
function copiesSecret(request: PopupRequest): boolean {
  if (request.type === "credentials") return request.purpose === "copyPassword";
  if (request.type === "totp") return request.purpose === "copy";
  return request.type === "armClipboardClear";
}

/** What the host answers a popup request with: a lock or an armed clear only need the status. */
function forHost(request: PopupRequest): HostRequest {
  return request.type === "lock" || request.type === "armClipboardClear"
    ? { type: "status" }
    : request;
}

function isStored(value: unknown): value is Stored {
  const v = value as Partial<Stored> | undefined;
  return typeof v?.lockAt === "number" && isUnlockedState(v.unlocked);
}

export type Background = ReturnType<typeof createBackground>;

/**
 * The background's state: the unlocked vault lives in the host's memory and, so a host or a
 * background that was stopped can come back unlocked, in `storage.session` (memory only, gone with
 * the browser). Locks `autoLockMs` after the popup was last used, and clears a copied secret from
 * the clipboard `clipboardClearMs` after the copy. See apps/extension/CLAUDE.md.
 */
export function createBackground(
  api: BackgroundApi,
  host: HostLink,
  autoLockMs: number,
  clipboardClearMs: number,
) {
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

  /**
   * Armed before the password leaves for the popup, so a popup closed mid-copy still gets it
   * cleared. An alarm, not a timer: the popup closes on the click that pastes, the background stops.
   */
  async function armClipboardClear() {
    await api.alarms.create(CLIPBOARD_CLEAR_ALARM, { when: api.now() + clipboardClearMs });
  }

  async function clearClipboard() {
    await api.alarms.clear(CLIPBOARD_CLEAR_ALARM);
    await readyHost();
    seen(await host.call({ type: "clearClipboard" }));
  }

  async function lock() {
    await forget();
    // As on web, a lock clears a pending copy at once.
    if (await api.alarms.get(CLIPBOARD_CLEAR_ALARM)) await clearClipboard();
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
      if (copiesSecret(request)) await armClipboardClear();
      await readyHost();
      const reply = await host.call(forHost(request));
      seen(reply);
      // Every popup request is activity: it restarts the auto-lock timer.
      await keep(reply.unlocked);
      return popupReply(reply);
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
    if (name === CLIPBOARD_CLEAR_ALARM) return await serial(clearClipboard);
    if (name !== AUTO_LOCK_ALARM) return;
    await serial(async () => {
      const stored = await read();
      if (!stored || stored.lockAt <= api.now()) await lock();
    });
  }

  /**
   * A browser start: `storage.session` is empty already; nothing of a previous run stays. Chrome
   * can keep alarms across a restart: a copy still pending is cleared now, as a lock would.
   */
  async function startup() {
    await serial(async () => {
      await forget();
      if (await api.alarms.get(CLIPBOARD_CLEAR_ALARM)) await clearClipboard();
    });
  }

  return { handlePopup, hostChanged, alarm, startup };
}
