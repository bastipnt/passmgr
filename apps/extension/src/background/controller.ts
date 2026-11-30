import type {
  Credentials,
  FillMessage,
  HostReply,
  HostRequest,
  LoginFieldReply,
  LoginItem,
  MenuFillOutcome,
  MenuItem,
  MenuReply,
  MenuRequest,
  PopupReply,
  PopupRequest,
  UnlockedState,
} from "../shared/protocol";
import { isFillReply, isUnlockedState } from "../shared/protocol";
import type { LoginFrame } from "./frames";

export const AUTO_LOCK_ALARM = "passmgr-auto-lock";
export const CLIPBOARD_CLEAR_ALARM = "passmgr-clipboard-clear";
const STATE_KEY = "unlocked";
const FRAMES_KEY = "menuFrames";
/** The frames whose menus stay answerable; an older one's menu says `gone` (focus the field again). */
export const MENU_FRAMES_LIMIT = 32;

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
  /** `tabs.sendMessage` to one frame's content script; rejects when the frame has none. */
  sendToFrame(tabId: number, frameId: number, message: unknown): Promise<unknown>;
  /** An unguessable token for a menu frame. */
  randomToken(): string;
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

/**
 * The menu's view of a login the host listed for the frame. One click fills only a login saved for
 * the frame's exact origin, in a frame of the top page's origin; anything else needs a confirm.
 */
function menuItem(login: LoginItem, frame: LoginFrame): MenuItem {
  return {
    recordId: login.recordId,
    title: login.title,
    ...(login.username && { username: login.username }),
    ...(login.host && { host: login.host }),
    confirm: login.sameOrigin !== true || frame.crossOrigin,
  };
}

function isLoginFrame(value: unknown): value is LoginFrame {
  const v = value as Partial<LoginFrame> | undefined;
  return (
    typeof v?.tabId === "number" &&
    typeof v.frameId === "number" &&
    typeof v.url === "string" &&
    typeof v.origin === "string" &&
    typeof v.crossOrigin === "boolean"
  );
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

  async function menuFrames(): Promise<[string, LoginFrame][]> {
    const { [FRAMES_KEY]: value } = await api.session.get(FRAMES_KEY);
    if (typeof value !== "object" || value === null) return [];
    return Object.entries(value).filter((entry): entry is [string, LoginFrame] =>
      isLoginFrame(entry[1]),
    );
  }

  /**
   * A content script reported a login field: the frame (as the browser reported the sender) gets a
   * token its menu iframe asks with. Kept in `storage.session`, so a restarted background knows it.
   */
  async function loginField(frame: LoginFrame): Promise<LoginFieldReply> {
    return await serial(async () => {
      const others = (await menuFrames()).filter(
        ([, known]) => known.tabId !== frame.tabId || known.frameId !== frame.frameId,
      );
      const token = api.randomToken();
      const kept = [...others.slice(-(MENU_FRAMES_LIMIT - 1)), [token, frame] as const];
      await api.session.set({ [FRAMES_KEY]: Object.fromEntries(kept) });
      return { token };
    });
  }

  async function fillFrame(frame: LoginFrame, credentials: Credentials): Promise<MenuFillOutcome> {
    const message: FillMessage = {
      target: "content",
      fill: { ...credentials, origin: frame.origin },
    };
    try {
      const reply = await api.sendToFrame(frame.tabId, frame.frameId, message);
      if (!isFillReply(reply)) return "no_form";
      return reply.filled ? "filled" : reply.reason;
    } catch {
      return "no_script";
    }
  }

  /**
   * The inline menu's requests, from a menu iframe in tab `tabId`. The logins are the host's for
   * the frame's URL as the browser reported it; they go to the menu only, never to a content script.
   * Listing doesn't restart the auto-lock (a focused field isn't use of the vault); a fill does.
   */
  async function handleMenu(request: MenuRequest, tabId: number): Promise<MenuReply> {
    return await serial(async () => {
      const frame = (await menuFrames()).find(([token]) => token === request.token)?.[1];
      if (!frame || frame.tabId !== tabId) return { state: "gone" };
      await lockIfDue();
      // Locked: no need to start a host just to hear it.
      if (!(await read())) return { state: "locked" };
      await readyHost();
      const listed = await host.call({ type: "logins", query: "", pageUrl: frame.url });
      seen(listed);
      if (!listed.unlocked) {
        await forget();
        return { state: "locked" };
      }
      const logins = (listed.logins?.suggested ?? []).map((login) => menuItem(login, frame));
      if (request.type === "logins") {
        const page = { host: new URL(frame.url).hostname, crossOrigin: frame.crossOrigin };
        return { state: "open", page, logins };
      }
      const login = logins.find((item) => item.recordId === request.recordId);
      if (!login) return { state: "fill", outcome: "not_listed" };
      if (login.confirm && !request.confirmed) return { state: "fill", outcome: "confirm" };
      const reply = await host.call({
        type: "credentials",
        recordId: login.recordId,
        purpose: "fill",
      });
      seen(reply);
      await keep(reply.unlocked);
      if (!reply.credentials) return { state: "fill", outcome: "not_listed" };
      return { state: "fill", outcome: await fillFrame(frame, reply.credentials) };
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

  return { handlePopup, hostChanged, alarm, startup, loginField, handleMenu };
}
