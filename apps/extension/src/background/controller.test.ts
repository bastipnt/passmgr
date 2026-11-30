import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  FillReply,
  HostReply,
  HostRequest,
  LoginItem,
  UnlockedState,
  VaultStatus,
} from "../shared/protocol";
import {
  AUTO_LOCK_ALARM,
  type BackgroundApi,
  CLIPBOARD_CLEAR_ALARM,
  createBackground,
  type HostLink,
  MENU_FRAMES_LIMIT,
} from "./controller";
import type { LoginFrame } from "./frames";

const AUTO_LOCK_MS = 15 * 60_000;
const CLIPBOARD_CLEAR_MS = 30_000;
const UNLOCKED: UnlockedState = {
  profileId: "p1",
  bundle: {
    accountKeyB64: "a2V5",
    server: { sessionId: "s1", authKeyB64: "YQ==", authSaltB64: "cw==" },
  },
};
/** The host's logins for any page: one saved for its exact origin, one for a domain above it. */
const PAGE_LOGINS: LoginItem[] = [
  {
    recordId: "exact",
    title: "Mail",
    username: "me",
    host: "mail.example.com",
    fitsPage: true,
    sameOrigin: true,
    hasTotp: true,
  },
  { recordId: "cover", title: "Example", host: "example.com", fitsPage: true, sameOrigin: false },
];
const locked: VaultStatus = { unlocked: false, activeProfileId: "p1", profiles: [] };
const open: VaultStatus = { unlocked: true, mode: "online", activeProfileId: "p1", profiles: [] };

function fakeApi() {
  const session = new Map<string, unknown>();
  const alarms = new Map<string, number>();
  const clock = { now: 1_000 };
  const sent: { tabId: number; frameId: number; message: unknown }[] = [];
  const frames = { reply: { filled: true } as FillReply | Error };
  let tokens = 0;
  const api: BackgroundApi = {
    session: {
      get: async (key) => (session.has(key) ? { [key]: structuredClone(session.get(key)) } : {}),
      set: async (items) => {
        for (const [k, v] of Object.entries(items)) session.set(k, structuredClone(v));
      },
      remove: async (key) => {
        session.delete(key);
      },
    },
    alarms: {
      create: (name, { when }) => {
        alarms.set(name, when);
      },
      clear: async (name) => alarms.delete(name),
      get: async (name) =>
        alarms.has(name) ? { name, scheduledTime: alarms.get(name) } : undefined,
    },
    now: () => clock.now,
    sendToFrame: async (tabId, frameId, message) => {
      sent.push({ tabId, frameId, message });
      if (frames.reply instanceof Error) throw frames.reply;
      return frames.reply;
    },
    randomToken: () => `token-${++tokens}`,
  };
  return { api, session, alarms, clock, sent, frames };
}

/** A host whose vault opens with "right" and stays open until locked; restarts locked. */
function fakeHost() {
  const state = { running: false, unlocked: null as UnlockedState | null, seq: 0 };
  const calls: HostRequest[] = [];
  const reply = (error?: HostReply["error"]): HostReply => ({
    status: state.unlocked ? open : locked,
    unlocked: state.unlocked,
    seq: state.seq,
    ...(error && { error }),
  });
  const link: HostLink = {
    running: async () => state.running,
    start: async () => {
      state.running = true;
      state.unlocked = null;
      state.seq = 0;
    },
    call: async (request) => {
      calls.push(request);
      switch (request.type) {
        case "unlock":
        case "signIn":
          if (request.password !== "right") return reply("failed");
          state.unlocked = UNLOCKED;
          return reply();
        case "restore":
          state.unlocked = request.unlocked;
          return reply();
        case "lock":
          state.unlocked = null;
          return reply();
        case "logins":
          return {
            ...reply(),
            logins: {
              suggested: request.pageUrl && state.unlocked ? PAGE_LOGINS : [],
              results: [{ recordId: "r1", title: "Mail" }],
            },
          };
        case "credentials":
          return { ...reply(), credentials: { username: "me", password: "pw" } };
        case "totp":
          return { ...reply(), totp: { code: "123456", expiresIn: 12 } };
        default:
          return reply();
      }
    },
  };
  return { link, state, calls };
}

let env: ReturnType<typeof fakeApi>;
let host: ReturnType<typeof fakeHost>;
let background: ReturnType<typeof createBackground>;

beforeEach(() => {
  env = fakeApi();
  host = fakeHost();
  background = createBackground(env.api, host.link, AUTO_LOCK_MS, CLIPBOARD_CLEAR_MS);
});

const unlock = (password = "right") =>
  background.handlePopup({ type: "unlock", profileId: "p1", password });

describe("background", () => {
  it("keeps the unlocked state in storage.session and arms the auto-lock, never handing it to the popup", async () => {
    const reply = await unlock();

    expect(reply).toEqual({ status: open });
    expect(env.session.get("unlocked")).toEqual({
      unlocked: UNLOCKED,
      lockAt: 1_000 + AUTO_LOCK_MS,
    });
    expect(env.alarms.get(AUTO_LOCK_ALARM)).toBe(1_000 + AUTO_LOCK_MS);
  });

  it("stores nothing for a failed unlock and passes the error on", async () => {
    expect(await unlock("wrong")).toEqual({ status: locked, error: "failed" });
    expect(env.session.size).toBe(0);
    expect(env.alarms.size).toBe(0);
  });

  it("reopens the vault in a host that was stopped (offscreen closed, event page unloaded)", async () => {
    await unlock();
    host.state.running = false;
    host.state.unlocked = null;

    const reply = await background.handlePopup({ type: "status" });

    expect(host.calls.at(-2)).toEqual({ type: "restore", unlocked: UNLOCKED });
    expect(reply.status.unlocked).toBe(true);
  });

  it("survives the background being stopped: a new one reads the state back", async () => {
    await unlock();
    host.state.running = false;
    host.state.unlocked = null;
    const restarted = createBackground(env.api, host.link, AUTO_LOCK_MS, CLIPBOARD_CLEAR_MS);

    expect((await restarted.handlePopup({ type: "status" })).status.unlocked).toBe(true);
  });

  it("forgets a state the host can't reopen", async () => {
    await unlock();
    host.state.running = false;
    const link: HostLink = {
      ...host.link,
      call: async (request) =>
        request.type === "restore"
          ? { status: locked, unlocked: null, seq: 0 }
          : await host.link.call(request),
    };
    const reply = await createBackground(
      env.api,
      link,
      AUTO_LOCK_MS,
      CLIPBOARD_CLEAR_MS,
    ).handlePopup({
      type: "status",
    });

    expect(reply.status.unlocked).toBe(false);
    expect(env.session.size).toBe(0);
  });

  it("locks when the auto-lock alarm fires", async () => {
    await unlock();
    env.clock.now += AUTO_LOCK_MS;

    await background.alarm(AUTO_LOCK_ALARM);

    expect(host.state.unlocked).toBeNull();
    expect(env.session.size).toBe(0);
    expect(env.alarms.size).toBe(0);
  });

  it("restarts the timer on popup use, so an earlier alarm doesn't lock", async () => {
    await unlock();
    env.clock.now += AUTO_LOCK_MS - 1;
    await background.handlePopup({ type: "status" });

    await background.alarm(AUTO_LOCK_ALARM);

    expect(host.state.unlocked).toEqual(UNLOCKED);
    expect(env.alarms.get(AUTO_LOCK_ALARM)).toBe(env.clock.now + AUTO_LOCK_MS);
  });

  it("locks before answering when the alarm was missed", async () => {
    await unlock();
    env.clock.now += AUTO_LOCK_MS + 1;

    const reply = await background.handlePopup({ type: "status" });

    expect(reply.status.unlocked).toBe(false);
    expect(host.calls).toContainEqual({ type: "lock" });
  });

  it("ignores other alarms", async () => {
    await unlock();
    env.clock.now += AUTO_LOCK_MS;
    await background.alarm("something-else");
    expect(host.state.unlocked).toEqual(UNLOCKED);
  });

  it("locks on request", async () => {
    await unlock();
    const reply = await background.handlePopup({ type: "lock" });

    expect(reply.status.unlocked).toBe(false);
    expect(env.session.size).toBe(0);
  });

  it("forgets everything of a previous browser run on startup", async () => {
    await unlock();
    await background.startup();
    expect(env.session.size).toBe(0);
    expect(env.alarms.size).toBe(0);
  });

  it("takes the host's own changes without extending the timer, and drops them once locked", async () => {
    await unlock();
    const offline = { ...UNLOCKED, bundle: { accountKeyB64: UNLOCKED.bundle.accountKeyB64 } };
    env.clock.now += 60_000;

    await background.hostChanged(offline, 1);
    expect(env.session.get("unlocked")).toEqual({
      unlocked: offline,
      lockAt: 1_000 + AUTO_LOCK_MS,
    });

    await background.hostChanged(null, 2);
    expect(env.session.size).toBe(0);
    await background.hostChanged(UNLOCKED, 3);
    expect(env.session.size).toBe(0);
  });

  it("drops a host report the reply of a sign-in it queued behind already covers", async () => {
    await unlock();
    const reports: Promise<void>[] = [];
    // Unlocking another profile: the host locks the open one first and reports it mid-request.
    const switching: HostLink = {
      ...host.link,
      call: async (request) => {
        if (request.type !== "unlock") return await host.link.call(request);
        host.state.seq += 1;
        host.state.unlocked = null;
        reports.push(background.hostChanged(null, host.state.seq));
        const other = { ...UNLOCKED, profileId: "p2" };
        await host.link.call(request);
        host.state.unlocked = other;
        host.state.seq += 1;
        reports.push(background.hostChanged(other, host.state.seq));
        return { status: open, unlocked: other, seq: host.state.seq - 1 };
      },
    };
    background = createBackground(env.api, switching, AUTO_LOCK_MS, CLIPBOARD_CLEAR_MS);

    await background.handlePopup({ type: "unlock", profileId: "p2", password: "right" });
    await Promise.all(reports);

    expect(env.session.get("unlocked")).toMatchObject({ unlocked: { profileId: "p2" } });
    expect(env.alarms.get(AUTO_LOCK_ALARM)).toBe(1_000 + AUTO_LOCK_MS);
  });

  it("ignores a host report older than the last one it took", async () => {
    await unlock();
    const offline = { ...UNLOCKED, bundle: { accountKeyB64: UNLOCKED.bundle.accountKeyB64 } };
    await background.hostChanged(offline, 2);
    await background.hostChanged(null, 1);
    expect(env.session.get("unlocked")).toMatchObject({ unlocked: offline });
  });

  it("runs requests one at a time", async () => {
    const order: string[] = [];
    const slow: HostLink = {
      ...host.link,
      call: async (request) => {
        order.push(`start ${request.type}`);
        await new Promise((resolve) => setTimeout(resolve, 5));
        order.push(`end ${request.type}`);
        return await host.link.call(request);
      },
    };
    const serial = createBackground(env.api, slow, AUTO_LOCK_MS, CLIPBOARD_CLEAR_MS);
    await Promise.all([
      serial.handlePopup({ type: "unlock", profileId: "p1", password: "right" }),
      serial.handlePopup({ type: "status" }),
    ]);
    expect(order).toEqual(["start unlock", "end unlock", "start status", "end status"]);
  });

  it("does not start a host just to lock it on the alarm", async () => {
    const start = vi.spyOn(host.link, "start");
    await background.alarm(AUTO_LOCK_ALARM);
    expect(start).not.toHaveBeenCalled();
  });
});

const copyPassword = () =>
  background.handlePopup({ type: "credentials", recordId: "r1", purpose: "copyPassword" });

describe("logins and the clipboard", () => {
  it("passes the host's logins and credentials on, never the unlocked state", async () => {
    await unlock();
    expect(await background.handlePopup({ type: "logins", query: "" })).toEqual({
      status: open,
      logins: { suggested: [], results: [{ recordId: "r1", title: "Mail" }] },
    });
    expect(
      await background.handlePopup({ type: "credentials", recordId: "r1", purpose: "fill" }),
    ).toEqual({
      status: open,
      credentials: { username: "me", password: "pw" },
    });
  });

  it("arms the clipboard clear before it hands out a password to copy", async () => {
    await unlock();
    const armed: boolean[] = [];
    const watching: HostLink = {
      ...host.link,
      call: async (request) => {
        if (request.type === "credentials") armed.push(env.alarms.has(CLIPBOARD_CLEAR_ALARM));
        return await host.link.call(request);
      },
    };
    background = createBackground(env.api, watching, AUTO_LOCK_MS, CLIPBOARD_CLEAR_MS);

    await background.handlePopup({ type: "credentials", recordId: "r1", purpose: "copyPassword" });

    expect(armed).toEqual([true]);
    expect(env.alarms.get(CLIPBOARD_CLEAR_ALARM)).toBe(1_000 + CLIPBOARD_CLEAR_MS);
  });

  it("arms no clear for a fill or a username copy", async () => {
    await unlock();
    await background.handlePopup({ type: "credentials", recordId: "r1", purpose: "fill" });
    await background.handlePopup({ type: "credentials", recordId: "r1", purpose: "copyUsername" });
    await background.handlePopup({ type: "totp", recordId: "r1", purpose: "fill" });
    expect(env.alarms.has(CLIPBOARD_CLEAR_ALARM)).toBe(false);
  });

  it("arms the clipboard clear before it hands out a TOTP code to copy", async () => {
    await unlock();
    const armed: boolean[] = [];
    const watching: HostLink = {
      ...host.link,
      call: async (request) => {
        if (request.type === "totp") armed.push(env.alarms.has(CLIPBOARD_CLEAR_ALARM));
        return await host.link.call(request);
      },
    };
    background = createBackground(env.api, watching, AUTO_LOCK_MS, CLIPBOARD_CLEAR_MS);

    expect(await background.handlePopup({ type: "totp", recordId: "r1", purpose: "copy" })).toEqual(
      { status: open, totp: { code: "123456", expiresIn: 12 } },
    );
    expect(armed).toEqual([true]);
    expect(env.alarms.get(CLIPBOARD_CLEAR_ALARM)).toBe(1_000 + CLIPBOARD_CLEAR_MS);
  });

  it("arms the clipboard clear for a generated password, asking the host only its status", async () => {
    await unlock();
    expect(await background.handlePopup({ type: "armClipboardClear" })).toEqual({ status: open });
    expect(env.alarms.get(CLIPBOARD_CLEAR_ALARM)).toBe(1_000 + CLIPBOARD_CLEAR_MS);
    expect(host.calls.at(-1)).toEqual({ type: "status" });
  });

  it("clears the clipboard in the host when the alarm fires, starting a stopped one", async () => {
    await copyPassword();
    host.state.running = false;

    await background.alarm(CLIPBOARD_CLEAR_ALARM);

    expect(host.state.running).toBe(true);
    expect(host.calls.at(-1)).toEqual({ type: "clearClipboard" });
    expect(env.alarms.has(CLIPBOARD_CLEAR_ALARM)).toBe(false);
  });

  it("clears a pending copy at once on lock", async () => {
    await unlock();
    await copyPassword();

    await background.handlePopup({ type: "lock" });

    expect(host.calls).toContainEqual({ type: "clearClipboard" });
    expect(env.alarms.has(CLIPBOARD_CLEAR_ALARM)).toBe(false);
  });

  it("clears a copy still pending from the last browser run on startup", async () => {
    await unlock();
    await copyPassword();
    host.state.running = false;

    await background.startup();

    expect(host.calls.at(-1)).toEqual({ type: "clearClipboard" });
    expect(env.alarms.size).toBe(0);
  });

  it("starts no host on startup without a pending copy", async () => {
    await background.startup();
    expect(host.state.running).toBe(false);
  });

  it("leaves the clipboard alone on lock without a pending copy", async () => {
    await unlock();
    await background.handlePopup({ type: "lock" });
    expect(host.calls).not.toContainEqual({ type: "clearClipboard" });
  });
});

const FRAME: LoginFrame = {
  tabId: 7,
  frameId: 0,
  url: "https://mail.example.com/login",
  origin: "https://mail.example.com",
  crossOrigin: false,
};

describe("inline menu", () => {
  const openMenu = async (frame: LoginFrame = FRAME) => (await background.loginField(frame)).token;

  it("lists the frame's logins for its menu, from the URL the browser reported, never a password", async () => {
    await unlock();
    const token = await openMenu();

    const reply = await background.handleMenu({ type: "logins", token }, FRAME.tabId);

    expect(host.calls.at(-1)).toEqual({ type: "logins", query: "", pageUrl: FRAME.url });
    expect(reply).toEqual({
      state: "open",
      page: { host: "mail.example.com", crossOrigin: false },
      logins: [
        {
          recordId: "exact",
          title: "Mail",
          username: "me",
          host: "mail.example.com",
          confirm: false,
        },
        { recordId: "cover", title: "Example", host: "example.com", confirm: true },
      ],
    });
  });

  it("gives the content script a token only, and keeps the frame in storage.session", async () => {
    await unlock();
    const reply = await background.loginField(FRAME);
    expect(reply).toEqual({ token: "token-1" });
    expect(env.session.get("menuFrames")).toEqual({ "token-1": FRAME });
    expect(host.calls.some((call) => call.type === "logins")).toBe(false);
  });

  it("asks for a confirm for every login in a frame of another origin than the top page", async () => {
    await unlock();
    const frame = { ...FRAME, frameId: 3, crossOrigin: true };
    const token = await openMenu(frame);

    const reply = await background.handleMenu({ type: "logins", token }, frame.tabId);

    expect(reply).toMatchObject({ page: { crossOrigin: true } });
    expect(reply.state === "open" && reply.logins.map((login) => login.confirm)).toEqual([
      true,
      true,
    ]);
  });

  it("fills an exact match on one click, into the frame it was opened for", async () => {
    await unlock();
    const token = await openMenu();

    const reply = await background.handleMenu(
      { type: "fill", token, recordId: "exact", confirmed: false },
      FRAME.tabId,
    );

    expect(reply).toEqual({ state: "fill", outcome: "filled" });
    expect(host.calls.at(-1)).toEqual({ type: "credentials", recordId: "exact", purpose: "fill" });
    expect(env.sent).toEqual([
      {
        tabId: 7,
        frameId: 0,
        message: {
          target: "content",
          fill: { username: "me", password: "pw", origin: "https://mail.example.com" },
        },
      },
    ]);
  });

  it("fills a covering domain only once the user confirmed it", async () => {
    await unlock();
    const token = await openMenu();
    const fill = (confirmed: boolean) =>
      background.handleMenu({ type: "fill", token, recordId: "cover", confirmed }, FRAME.tabId);

    expect(await fill(false)).toEqual({ state: "fill", outcome: "confirm" });
    expect(host.calls.some((call) => call.type === "credentials")).toBe(false);
    expect(env.sent).toEqual([]);

    expect(await fill(true)).toEqual({ state: "fill", outcome: "filled" });
    expect(env.sent).toHaveLength(1);
  });

  it("never fills an exact match in a cross-origin frame without a confirm", async () => {
    await unlock();
    const frame = { ...FRAME, frameId: 3, crossOrigin: true };
    const token = await openMenu(frame);

    const reply = await background.handleMenu(
      { type: "fill", token, recordId: "exact", confirmed: false },
      frame.tabId,
    );

    expect(reply).toEqual({ state: "fill", outcome: "confirm" });
    expect(env.sent).toEqual([]);
  });

  it("refuses a login the frame isn't offered", async () => {
    await unlock();
    const token = await openMenu();
    const reply = await background.handleMenu(
      { type: "fill", token, recordId: "r1", confirmed: true },
      FRAME.tabId,
    );
    expect(reply).toEqual({ state: "fill", outcome: "not_listed" });
    expect(env.sent).toEqual([]);
  });

  it("answers nothing for an unknown token or a menu in another tab", async () => {
    await unlock();
    const token = await openMenu();
    expect(await background.handleMenu({ type: "logins", token: "guess" }, FRAME.tabId)).toEqual({
      state: "gone",
    });
    expect(await background.handleMenu({ type: "logins", token }, 8)).toEqual({ state: "gone" });
    expect(
      await background.handleMenu({ type: "fill", token, recordId: "exact", confirmed: true }, 8),
    ).toEqual({ state: "gone" });
    expect(env.sent).toEqual([]);
  });

  it("says locked without starting a host, and locks first when the auto-lock is due", async () => {
    const token = await openMenu();
    expect(await background.handleMenu({ type: "logins", token }, FRAME.tabId)).toEqual({
      state: "locked",
    });
    expect(host.state.running).toBe(false);

    await unlock();
    env.clock.now += AUTO_LOCK_MS + 1;
    expect(await background.handleMenu({ type: "logins", token }, FRAME.tabId)).toEqual({
      state: "locked",
    });
    expect(host.state.unlocked).toBeNull();
  });

  it("restarts the auto-lock on a fill, not on a listing", async () => {
    await unlock();
    const token = await openMenu();
    env.clock.now += 60_000;
    await background.handleMenu({ type: "logins", token }, FRAME.tabId);
    expect(env.alarms.get(AUTO_LOCK_ALARM)).toBe(1_000 + AUTO_LOCK_MS);

    await background.handleMenu(
      { type: "fill", token, recordId: "exact", confirmed: false },
      FRAME.tabId,
    );
    expect(env.alarms.get(AUTO_LOCK_ALARM)).toBe(env.clock.now + AUTO_LOCK_MS);
  });

  it("passes on why the frame's content script filled nothing", async () => {
    await unlock();
    const token = await openMenu();
    const fill = () =>
      background.handleMenu(
        { type: "fill", token, recordId: "exact", confirmed: false },
        FRAME.tabId,
      );

    env.frames.reply = { filled: false, reason: "moved" };
    expect(await fill()).toEqual({ state: "fill", outcome: "moved" });
    env.frames.reply = new Error("Could not establish connection");
    expect(await fill()).toEqual({ state: "fill", outcome: "no_script" });
  });

  it("keeps one token per frame and a bounded number of frames", async () => {
    const first = await openMenu();
    const second = await openMenu();
    expect(Object.keys(env.session.get("menuFrames") as object)).toEqual([second]);
    expect(first).not.toBe(second);

    for (let frameId = 1; frameId <= MENU_FRAMES_LIMIT + 5; frameId++)
      await openMenu({ ...FRAME, frameId });
    expect(Object.keys(env.session.get("menuFrames") as object)).toHaveLength(MENU_FRAMES_LIMIT);
  });
});
