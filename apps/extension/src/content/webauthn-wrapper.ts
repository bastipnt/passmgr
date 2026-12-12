import {
  BRIDGE_CONTENT,
  BRIDGE_PAGE,
  bufferOf,
  type ContentBridgeMessage,
  type PageBridgeMessage,
  type PasskeyCreateRequest,
  type PasskeyCredential,
  toCreateRequest,
} from "../shared/webauthn-bridge";

/**
 * How long `create` waits for the content script to take the request: it starts at
 * `document_idle`, this wrapper at `document_start`. Unanswered, the browser's own `create` runs.
 */
export const ACK_WAIT_MS = 2_000;
const RESEND_MS = 100;

/** WebAuthn's own bounds for a request's `timeout`, as Chrome clamps it. */
const DEFAULT_TIMEOUT_MS = 300_000;
const MIN_TIMEOUT_MS = 10_000;
const MAX_TIMEOUT_MS = 600_000;

const NOT_ALLOWED = "The operation either timed out or was not allowed.";
const ERROR_TEXT = {
  NotAllowedError: NOT_ALLOWED,
  InvalidStateError: "The authenticator already holds one of the excluded credentials.",
} as const;

type PageWindow = Window & typeof globalThis;
type Create = (options?: CredentialCreationOptions) => Promise<Credential | null>;

function isContentMessage(data: unknown, id: string): data is ContentBridgeMessage {
  if (typeof data !== "object" || data === null) return false;
  const message = data as Partial<Record<string, unknown>>;
  return (
    message.bridge === BRIDGE_CONTENT &&
    message.id === id &&
    (message.ack === true || (typeof message.result === "object" && message.result !== null))
  );
}

function timeoutOf(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return DEFAULT_TIMEOUT_MS;
  return Math.min(Math.max(value, MIN_TIMEOUT_MS), MAX_TIMEOUT_MS);
}

function define(target: object, values: Record<string, unknown>) {
  for (const [key, value] of Object.entries(values))
    Object.defineProperty(target, key, { value, enumerable: true });
}

/**
 * The provider's credential as a page expects it: an object of the page's own
 * `PublicKeyCredential` prototype (so `instanceof` holds) whose fields are its own properties.
 */
export function publicKeyCredential(
  win: PageWindow,
  credential: PasskeyCredential,
  request: PasskeyCreateRequest,
): PublicKeyCredential {
  const { credentialId: id, algorithm } = credential;
  const transports = () => [...credential.transports];
  const extensions = () => (request.credProps ? { credProps: { rk: true } } : {});
  const response: object = Object.create(
    win.AuthenticatorAttestationResponse?.prototype ?? Object.prototype,
  );
  define(response, {
    clientDataJSON: bufferOf(credential.clientDataJSON),
    attestationObject: bufferOf(credential.attestationObject),
    getTransports: transports,
    getAuthenticatorData: () => bufferOf(credential.authenticatorData),
    getPublicKey: () => bufferOf(credential.publicKey),
    getPublicKeyAlgorithm: () => algorithm,
  });
  const result: PublicKeyCredential = Object.create(
    win.PublicKeyCredential?.prototype ?? Object.prototype,
  );
  define(result, {
    id,
    rawId: bufferOf(id),
    type: "public-key",
    authenticatorAttachment: "platform",
    response,
    getClientExtensionResults: extensions,
    toJSON: () => ({
      id,
      rawId: id,
      type: "public-key",
      authenticatorAttachment: "platform",
      clientExtensionResults: extensions(),
      response: {
        clientDataJSON: credential.clientDataJSON,
        attestationObject: credential.attestationObject,
        authenticatorData: credential.authenticatorData,
        publicKey: credential.publicKey,
        publicKeyAlgorithm: algorithm,
        transports: transports(),
      },
    }),
  });
  return result;
}

/**
 * Hands one request to the content script and settles as it answers: the provider's credential,
 * the browser's own `create` (`native`), or a WebAuthn error. The page's abort signal and
 * timeout end it as they would the browser's call.
 */
function relay(
  win: PageWindow,
  request: PasskeyCreateRequest,
  options: CredentialCreationOptions,
  native: () => Promise<Credential | null>,
  ackWaitMs: number,
): Promise<Credential | null> {
  return new win.Promise((resolve, reject) => {
    const { signal } = options;
    if (signal?.aborted) return reject(signal.reason);
    const id = win.crypto.randomUUID();
    const started = Date.now();
    const post = (message: PageBridgeMessage) => win.postMessage(message, "/");
    const create: PageBridgeMessage = { bridge: BRIDGE_PAGE, id, create: request };
    const abort = () => post({ bridge: BRIDGE_PAGE, id, abort: true });

    function finish() {
      win.removeEventListener("message", onMessage);
      win.clearInterval(resend);
      win.clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    }
    function runNative() {
      finish();
      native().then(resolve, reject);
    }
    function onMessage(event: MessageEvent) {
      if (event.source !== win || !isContentMessage(event.data, id)) return;
      if ("ack" in event.data) return win.clearInterval(resend);
      const { result } = event.data;
      if ("native" in result) return runNative();
      finish();
      if ("credential" in result) resolve(publicKeyCredential(win, result.credential, request));
      else reject(new win.DOMException(ERROR_TEXT[result.error] ?? NOT_ALLOWED, result.error));
    }
    function onAbort() {
      abort();
      finish();
      reject(signal?.reason);
    }

    win.addEventListener("message", onMessage);
    signal?.addEventListener("abort", onAbort);
    post(create);
    const resend = win.setInterval(() => {
      if (Date.now() - started < ackWaitMs) return post(create);
      // A content script that starts after this still sees the abort and drops the request.
      abort();
      runNative();
    }, RESEND_MS);
    const timer = win.setTimeout(() => {
      abort();
      finish();
      reject(new win.DOMException(NOT_ALLOWED, "NotAllowedError"));
    }, timeoutOf(options.publicKey?.timeout));
  });
}

/**
 * Wraps the page's `navigator.credentials.create` (`CredentialsContainer.prototype.create`)
 * so a `publicKey` request goes to the extension first. A Proxy of the browser's function, put
 * back with its own property descriptor: name, length and `call` stay the browser's.
 */
export function installWebAuthnWrapper(win: PageWindow, ackWaitMs = ACK_WAIT_MS): void {
  const proto = win.CredentialsContainer?.prototype;
  const descriptor = proto && Object.getOwnPropertyDescriptor(proto, "create");
  if (!descriptor || typeof descriptor.value !== "function") return;
  const wrapped = new Proxy(descriptor.value as Create, {
    apply(target, thisArg: unknown, args: Parameters<Create>) {
      const [options] = args;
      const request =
        thisArg instanceof win.CredentialsContainer &&
        options?.publicKey &&
        (options as { mediation?: string }).mediation !== "conditional"
          ? toCreateRequest(options.publicKey)
          : undefined;
      const native = () => Reflect.apply(target, thisArg, args);
      if (!request || !options) return native();
      return relay(win, request, options, native, ackWaitMs);
    },
  });
  Object.defineProperty(proto, "create", { ...descriptor, value: wrapped });
}
