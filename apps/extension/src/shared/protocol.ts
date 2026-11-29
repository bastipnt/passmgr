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

/** What the popup asks the background. */
export type PopupRequest =
  | { type: "status" }
  | { type: "signIn"; email: string; password: string; secondFactorCode?: string }
  | { type: "unlock"; profileId: string; password: string; secondFactorCode?: string }
  | { type: "lock" };

export type PopupReply = { status: VaultStatus; error?: SignInError };

/**
 * The unlocked vault as the background keeps it in `storage.session` (memory only): the profile and
 * its login bundle (account key, server session). Never sent to the popup.
 */
export type UnlockedState = { profileId: string; bundle: LoginBundle };

/** What the background asks the vault host (offscreen document on Chrome, event page on Firefox). */
export type HostRequest = PopupRequest | { type: "restore"; unlocked: UnlockedState };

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

type FieldChecks = Record<string, (value: unknown) => boolean>;

/** The popup's requests and their fields: anything else (e.g. `restore`) never reaches the host. */
const POPUP_REQUEST_FIELDS: Record<PopupRequest["type"], FieldChecks> = {
  status: {},
  signIn: { email: isString, password: isString, secondFactorCode: isOptionalString },
  unlock: { profileId: isString, password: isString, secondFactorCode: isOptionalString },
  lock: {},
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

type Sender = { id?: string; url?: string };

/**
 * Only the extension's own pages (popup, offscreen document, background) may talk to the background
 * or the host: a content script runs in a web page, its sender URL is the page's.
 */
export function isExtensionPage(sender: Sender, extensionId: string, extensionOrigin: string) {
  return sender.id === extensionId && sender.url?.startsWith(extensionOrigin) === true;
}
