import type { LoginError, SessionMode, UnlockError } from "@repo/client";
import type { LoginBundle, ProfileMode } from "@repo/store";

/** A profile on this device, as the popup lists it. */
export type ProfileSummary = {
  profileId: string;
  mode: ProfileMode;
  email: string | null;
  label: string;
};

export type VaultStatus = {
  unlocked: boolean;
  /** Undefined while locked. */
  mode?: SessionMode;
  activeProfileId: string | null;
  profiles: ProfileSummary[];
};

/**
 * Why a sign-in or unlock didn't open the vault. `second_factor_required`: the account asks for a
 * code and none was sent; `second_factor_invalid`: the code sent was wrong.
 */
export type SignInError =
  | LoginError
  | UnlockError
  | "second_factor_required"
  | "second_factor_invalid";

/**
 * A login as the popup lists it: never its password. `fitsPage`: a website of it fits the current
 * tab (`loginFitsPage`), so a fill needs no confirm.
 */
export type LoginItem = {
  recordId: string;
  title: string;
  username?: string;
  host?: string;
  fitsPage?: boolean;
  /** The login has a TOTP secret: the popup can ask for its current code (never the secret). */
  hasTotp?: boolean;
};

/**
 * `suggested`: the logins for the current tab's website; `results`: the search's (all, A–Z, without one).
 * `syncing`: the profile has never synced, so the list may miss records the first sync brings.
 */
export type LoginList = { suggested: LoginItem[]; results: LoginItem[]; syncing?: true };

/** One login's username and password, asked for a copy or a fill. */
export type Credentials = { username: string; password: string };

/** What the popup asks a login's credentials for: a password copy arms the clipboard clear first. */
export type CredentialsPurpose = "fill" | "copyUsername" | "copyPassword";

/** What the popup asks a login's current TOTP code for: a copy arms the clipboard clear first. */
export type TotpPurpose = "copy" | "fill";

/** A login's current TOTP code and the seconds it stays valid; its secret stays in the host. */
export type TotpCode = { code: string; expiresIn: number };

/** What the popup asks the background. */
export type PopupRequest =
  | { type: "status" }
  | { type: "signIn"; email: string; password: string; secondFactorCode?: string }
  | { type: "unlock"; profileId: string; password: string; secondFactorCode?: string }
  | { type: "lock" }
  | { type: "logins"; query: string; pageUrl?: string }
  | { type: "credentials"; recordId: string; purpose: CredentialsPurpose }
  | { type: "totp"; recordId: string; purpose: TotpPurpose }
  | { type: "armClipboardClear" };

export type PopupReply = {
  status: VaultStatus;
  error?: SignInError;
  logins?: LoginList;
  /** Missing for a login that isn't in the open vault. */
  credentials?: Credentials;
  /** Missing for a login without a TOTP secret (or one whose codes can't be made). */
  totp?: TotpCode;
};

/**
 * The unlocked vault as the background keeps it in `storage.session` (memory only): the profile and
 * its login bundle (account key, server session). Never sent to the popup.
 */
export type UnlockedState = { profileId: string; bundle: LoginBundle };

/** What the background asks the vault host (offscreen document on Chrome, event page on Firefox). */
export type HostRequest =
  | PopupRequest
  | { type: "restore"; unlocked: UnlockedState }
  | { type: "clearClipboard" };

/**
 * `unlocked`: the state to keep after the request, null once locked. `seq`: how many
 * `unlockedChanged` reports the host had sent when it read that state; a report up to it is older.
 */
export type HostReply = PopupReply & { unlocked: UnlockedState | null; seq: number };

/** The host's own change to the unlocked state; `seq` counts the host's reports, from 1. */
export type UnlockedChanged = { unlockedChanged: UnlockedState | null; seq: number };

/** Runtime messages, by who they are for. */
export type ExtensionMessage =
  | { target: "background"; request: PopupRequest }
  | ({ target: "background" } & UnlockedChanged)
  | { target: "host"; request: HostRequest };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

const isString = (value: unknown) => typeof value === "string";
const isOptionalString = (value: unknown) => value === undefined || isString(value);
const PURPOSES = new Set<unknown>([
  "fill",
  "copyUsername",
  "copyPassword",
] satisfies CredentialsPurpose[]);
const TOTP_PURPOSES = new Set<unknown>(["copy", "fill"] satisfies TotpPurpose[]);

type FieldChecks = Record<string, (value: unknown) => boolean>;

/**
 * The popup's requests and their fields: anything else (e.g. `restore`, `clearClipboard`) never
 * reaches the host.
 */
const POPUP_REQUEST_FIELDS: Record<PopupRequest["type"], FieldChecks> = {
  status: {},
  signIn: { email: isString, password: isString, secondFactorCode: isOptionalString },
  unlock: { profileId: isString, password: isString, secondFactorCode: isOptionalString },
  lock: {},
  logins: { query: isString, pageUrl: isOptionalString },
  credentials: { recordId: isString, purpose: (value) => PURPOSES.has(value) },
  totp: { recordId: isString, purpose: (value) => TOTP_PURPOSES.has(value) },
  armClipboardClear: {},
};

export function isPopupRequest(value: unknown): value is PopupRequest {
  if (!isRecord(value) || typeof value.type !== "string") return false;
  if (!Object.hasOwn(POPUP_REQUEST_FIELDS, value.type)) return false;
  const fields: FieldChecks = POPUP_REQUEST_FIELDS[value.type as PopupRequest["type"]];
  const known = Object.keys(value).every((key) => key === "type" || Object.hasOwn(fields, key));
  return known && Object.entries(fields).every(([key, check]) => check(value[key]));
}

export function isPopupMessage(
  message: unknown,
): message is { target: "background"; request: PopupRequest } {
  return isRecord(message) && message.target === "background" && isPopupRequest(message.request);
}

export function isUnlockedChangedMessage(
  message: unknown,
): message is { target: "background" } & UnlockedChanged {
  return (
    isRecord(message) &&
    message.target === "background" &&
    "unlockedChanged" in message &&
    typeof message.seq === "number"
  );
}

export function isHostMessage(
  message: unknown,
): message is { target: "host"; request: HostRequest } {
  return (
    isRecord(message) &&
    message.target === "host" &&
    isRecord(message.request) &&
    typeof message.request.type === "string"
  );
}

export function isUnlockedState(value: unknown): value is UnlockedState {
  return (
    isRecord(value) &&
    typeof value.profileId === "string" &&
    isRecord(value.bundle) &&
    typeof value.bundle.accountKeyB64 === "string"
  );
}

export function isHostReply(value: unknown): value is HostReply {
  return (
    isRecord(value) &&
    isRecord(value.status) &&
    "unlocked" in value &&
    typeof value.seq === "number"
  );
}

/**
 * The popup's fill for the content script of the tab's top frame: the one login the user chose,
 * for the page origin the popup saw (the tab may have navigated since).
 */
export type FillMessage = { target: "content"; fill: Credentials & { origin: string } };

/** The popup's fill of one login's current TOTP code into the page's one-time-code field. */
export type FillCodeMessage = { target: "content"; fillCode: { code: string; origin: string } };

/** `moved`: the tab's page no longer has the origin the popup saw, so nothing was filled. */
export type FillReply = { filled: true } | { filled: false; reason: "no_form" | "moved" };

export function isFillMessage(message: unknown): message is FillMessage {
  if (!isRecord(message) || message.target !== "content" || !isRecord(message.fill)) return false;
  const { origin, username, password } = message.fill;
  return isString(origin) && isString(username) && isString(password);
}

export function isFillCodeMessage(message: unknown): message is FillCodeMessage {
  if (!isRecord(message) || message.target !== "content" || !isRecord(message.fillCode))
    return false;
  const { origin, code } = message.fillCode;
  return isString(origin) && isString(code);
}

export type Sender = { id?: string; url?: string };

/**
 * Only the extension's own pages (popup, offscreen document, background) may talk to the background
 * or the host: a content script runs in a web page, its sender URL is the page's.
 */
export function isExtensionPage(sender: Sender, extensionId: string, extensionOrigin: string) {
  return sender.id === extensionId && sender.url?.startsWith(extensionOrigin) === true;
}
