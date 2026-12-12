import {
  type DecryptedRecord,
  isRecordType,
  MAX_FIELD_LENGTH,
  MAX_TITLE_LENGTH,
  type RecordData,
} from "@repo/schema";
import { toBase64 } from "@repo/util";
import { fromBase64Url, toBase64Url } from "../shared/base64url";
import {
  ES256,
  type PasskeyCreateRequest,
  type PasskeyCredential,
} from "../shared/webauthn-bridge";

/** Authenticator data flags (WebAuthn § 6.1). */
export const AUTH_DATA_FLAGS = {
  userPresent: 0x01,
  userVerified: 0x04,
  backupEligible: 0x08,
  backedUp: 0x10,
  attestedCredential: 0x40,
} as const;

// Unlocked and confirmed counts as user verification; a synced vault record is a backed-up credential.
const CREATE_FLAGS =
  AUTH_DATA_FLAGS.userPresent |
  AUTH_DATA_FLAGS.userVerified |
  AUTH_DATA_FLAGS.backupEligible |
  AUTH_DATA_FLAGS.backedUp |
  AUTH_DATA_FLAGS.attestedCredential;

const CREDENTIAL_ID_BYTES = 16;
/** "none" attestation: the AAGUID names no authenticator model. */
const AAGUID = new Uint8Array(16);
const TRANSPORTS = ["internal"];

/** The CBOR (RFC 8949) values attestation needs: integers, byte and text strings, maps. */
export type Cbor = number | string | Uint8Array | Map<Cbor, Cbor>;

function head(major: number, length: number): number[] {
  const type = major << 5;
  if (length < 24) return [type | length];
  if (length < 0x100) return [type | 24, length];
  if (length < 0x1_0000) return [type | 25, length >> 8, length & 0xff];
  return [
    type | 26,
    (length >>> 24) & 0xff,
    (length >> 16) & 0xff,
    (length >> 8) & 0xff,
    length & 0xff,
  ];
}

/** CBOR in the order given: callers pass map keys in CTAP2's canonical order. */
export function encodeCbor(value: Cbor): Uint8Array {
  const out: number[] = [];
  const add = (item: Cbor) => {
    if (typeof item === "number") {
      if (!Number.isInteger(item) || Math.abs(item) > 0xffff_ffff)
        throw new Error("CBOR: integers up to 32 bits only");
      out.push(...(item >= 0 ? head(0, item) : head(1, -1 - item)));
    } else if (typeof item === "string") {
      const bytes = new TextEncoder().encode(item);
      out.push(...head(3, bytes.length), ...bytes);
    } else if (item instanceof Uint8Array) {
      out.push(...head(2, item.length), ...item);
    } else {
      out.push(...head(5, item.size));
      for (const [key, entry] of item) {
        add(key);
        add(entry);
      }
    }
  };
  add(value);
  return Uint8Array.from(out);
}

/** The COSE_Key (RFC 9053) of an uncompressed P-256 point (`0x04 || x || y`), for ES256. */
export function es256CoseKey(point: Uint8Array): Uint8Array {
  if (point.length !== 65 || point[0] !== 0x04) throw new Error("Not an uncompressed P-256 point");
  return encodeCbor(
    new Map<Cbor, Cbor>([
      [1, 2],
      [3, ES256],
      [-1, 1],
      [-2, point.slice(1, 33)],
      [-3, point.slice(33)],
    ]),
  );
}

/** Authenticator data (WebAuthn § 6.1), with the attested credential data when one is made. */
export function authenticatorData(
  rpIdHash: Uint8Array,
  flags: number,
  signCount: number,
  attested?: { credentialId: Uint8Array; coseKey: Uint8Array },
): Uint8Array {
  const count = [
    (signCount >>> 24) & 0xff,
    (signCount >> 16) & 0xff,
    (signCount >> 8) & 0xff,
    signCount & 0xff,
  ];
  const parts = [...rpIdHash, flags, ...count];
  if (attested) {
    const { credentialId, coseKey } = attested;
    parts.push(...AAGUID, credentialId.length >> 8, credentialId.length & 0xff);
    parts.push(...credentialId, ...coseKey);
  }
  return Uint8Array.from(parts);
}

const sha256 = async (bytes: Uint8Array) =>
  new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource));

const canonicalId = (id: string) => {
  const bytes = fromBase64Url(id);
  return bytes ? toBase64Url(bytes) : id;
};

/** Whether the vault holds one of the request's excluded credentials for its rpId. */
export function holdsExcluded(
  records: readonly DecryptedRecord[],
  rpId: string,
  excludeCredentials: readonly string[],
): boolean {
  const excluded = new Set(excludeCredentials.map(canonicalId));
  return records.some(
    (record) =>
      isRecordType(record, "passkey") &&
      record.rpId === rpId &&
      record.credentialId !== undefined &&
      excluded.has(canonicalId(record.credentialId)),
  );
}

/** A passkey the provider made: the record to save and what the page gets. */
export type NewPasskey = { record: RecordData; credential: PasskeyCredential };

const limited = (text: string, max: number) => text.trim().slice(0, max);

/**
 * A new discoverable ES256 credential for `rpId` and the page at `origin`, with "none"
 * attestation: the key pair, its `passkey` record (PKCS8 private key) and the page's response.
 * Only for a request the background checked (`passkeyRpId`, `servesPasskeyRequest`).
 */
export async function createPasskey(
  { request, rpId, origin }: { request: PasskeyCreateRequest; rpId: string; origin: string },
  now = new Date(),
): Promise<NewPasskey> {
  const keys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ]);
  const point = new Uint8Array(await crypto.subtle.exportKey("raw", keys.publicKey));
  const spki = new Uint8Array(await crypto.subtle.exportKey("spki", keys.publicKey));
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", keys.privateKey));
  const credentialId = crypto.getRandomValues(new Uint8Array(CREDENTIAL_ID_BYTES));
  const authData = authenticatorData(
    await sha256(new TextEncoder().encode(rpId)),
    CREATE_FLAGS,
    0,
    { credentialId, coseKey: es256CoseKey(point) },
  );
  const challenge = toBase64Url(fromBase64Url(request.challenge) ?? new Uint8Array());
  // Same-origin frames only (the background sends cross-origin ones to the browser): crossOrigin is false.
  const clientData = { type: "webauthn.create", challenge, origin, crossOrigin: false };
  const attestationObject = encodeCbor(
    new Map<Cbor, Cbor>([
      ["fmt", "none"],
      ["attStmt", new Map()],
      ["authData", authData],
    ]),
  );
  const id = toBase64Url(credentialId);
  const userName = limited(request.userName, MAX_FIELD_LENGTH);
  const displayName = limited(request.userDisplayName, MAX_FIELD_LENGTH);
  const record: RecordData = {
    type: "passkey",
    title: limited(request.rpName, MAX_TITLE_LENGTH) || rpId,
    rpId,
    credentialId: id,
    userHandle: request.userId,
    ...(userName && { userName }),
    ...(displayName && { displayName }),
    privateKey: toBase64(pkcs8),
    signCount: 0,
    credentialCreatedAt: now.toISOString(),
  };
  pkcs8.fill(0);
  return {
    record,
    credential: {
      credentialId: id,
      clientDataJSON: toBase64Url(new TextEncoder().encode(JSON.stringify(clientData))),
      attestationObject: toBase64Url(attestationObject),
      authenticatorData: toBase64Url(authData),
      publicKey: toBase64Url(spki),
      algorithm: ES256,
      transports: [...TRANSPORTS],
    },
  };
}
