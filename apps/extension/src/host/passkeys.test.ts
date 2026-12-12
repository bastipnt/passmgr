import type { DecryptedRecord } from "@repo/schema";
import { fromBase64 } from "@repo/util";
import { describe, expect, it } from "vitest";
import { fromBase64Url, toBase64Url } from "../shared/base64url";
import type { PasskeyCreateRequest } from "../shared/webauthn-bridge";
import {
  AUTH_DATA_FLAGS,
  authenticatorData,
  type Cbor,
  createPasskey,
  encodeCbor,
  holdsExcluded,
} from "./passkeys";

/** A CBOR reader for what the attestation holds: ints, byte and text strings, maps. */
function decodeCbor(bytes: Uint8Array): Cbor {
  let at = 0;
  const length = (info: number) => {
    if (info < 24) return info;
    const size = ({ 24: 1, 25: 2, 26: 4 } as Record<number, number>)[info];
    if (!size) throw new Error(`Unsupported length ${info}`);
    let value = 0;
    for (let i = 0; i < size; i++) value = value * 256 + (bytes[at++] ?? 0);
    return value;
  };
  const read = (): Cbor => {
    const first = bytes[at++] ?? 0;
    const major = first >> 5;
    const n = length(first & 31);
    if (major === 0) return n;
    if (major === 1) return -1 - n;
    if (major === 2 || major === 3) {
      const slice = bytes.slice(at, at + n);
      at += n;
      return major === 2 ? slice : new TextDecoder().decode(slice);
    }
    if (major !== 5) throw new Error(`Unsupported major type ${major}`);
    const map = new Map<Cbor, Cbor>();
    for (let i = 0; i < n; i++) map.set(read(), read());
    return map;
  };
  const value = read();
  expect(at).toBe(bytes.length);
  return value;
}

const REQUEST: PasskeyCreateRequest = {
  rpId: "example.com",
  rpName: "Example",
  userId: toBase64Url(new TextEncoder().encode("user-1")),
  userName: "alice@example.com",
  userDisplayName: "Alice",
  challenge: toBase64Url(new Uint8Array(32).fill(7)),
  algorithms: [-7, -257],
  residentKey: "required",
  excludeCredentials: [],
  credProps: false,
};

const bytes = (b64url: string) => fromBase64Url(b64url) ?? new Uint8Array();
const sha256 = async (text: string) =>
  new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));

function passkeyRecord(fields: Record<string, unknown>): DecryptedRecord {
  return {
    recordId: "pk",
    vaultId: "v1",
    version: 1,
    schemaVersion: 1,
    clientUpdatedAt: "2026-09-01T10:00:00.000Z",
    created_at: null,
    firstCreatedAt: null,
    type: "passkey",
    title: "Example",
    ...fields,
  } as DecryptedRecord;
}

describe("encodeCbor", () => {
  it("encodes integers, strings, bytes and maps as RFC 8949 does", () => {
    expect([...encodeCbor(0)]).toEqual([0x00]);
    expect([...encodeCbor(23)]).toEqual([0x17]);
    expect([...encodeCbor(24)]).toEqual([0x18, 0x18]);
    expect([...encodeCbor(1000)]).toEqual([0x19, 0x03, 0xe8]);
    expect([...encodeCbor(-1)]).toEqual([0x20]);
    expect([...encodeCbor(-7)]).toEqual([0x26]);
    expect([...encodeCbor("fmt")]).toEqual([0x63, 0x66, 0x6d, 0x74]);
    expect([...encodeCbor(new Uint8Array([1, 2]))]).toEqual([0x42, 1, 2]);
    expect([...encodeCbor(new Map([[1, 2]]))]).toEqual([0xa1, 0x01, 0x02]);
  });
});

describe("authenticatorData", () => {
  it("is the rpId hash, the flags and a big-endian sign count", () => {
    const data = authenticatorData(new Uint8Array(32).fill(1), 0x05, 0x01020304);
    expect(data.length).toBe(37);
    expect(data.slice(32)).toEqual(new Uint8Array([0x05, 1, 2, 3, 4]));
  });
});

describe("createPasskey", () => {
  it("builds a none attestation with the rpId hash, the flags and the ES256 COSE key", async () => {
    const { credential } = await createPasskey({
      request: REQUEST,
      rpId: "example.com",
      origin: "https://login.example.com",
    });

    const attestation = decodeCbor(bytes(credential.attestationObject)) as Map<Cbor, Cbor>;
    expect([...attestation.keys()]).toEqual(["fmt", "attStmt", "authData"]);
    expect(attestation.get("fmt")).toBe("none");
    expect(attestation.get("attStmt")).toEqual(new Map());
    const authData = attestation.get("authData") as Uint8Array;
    expect(authData).toEqual(bytes(credential.authenticatorData));

    expect(authData.slice(0, 32)).toEqual(await sha256("example.com"));
    expect(authData[32]).toBe(
      AUTH_DATA_FLAGS.userPresent |
        AUTH_DATA_FLAGS.userVerified |
        AUTH_DATA_FLAGS.backupEligible |
        AUTH_DATA_FLAGS.backedUp |
        AUTH_DATA_FLAGS.attestedCredential,
    );
    expect(authData.slice(33, 37)).toEqual(new Uint8Array(4));
    expect(authData.slice(37, 53)).toEqual(new Uint8Array(16));
    const idLength = ((authData[53] ?? 0) << 8) | (authData[54] ?? 0);
    expect(idLength).toBe(16);
    expect(toBase64Url(authData.slice(55, 55 + idLength))).toBe(credential.credentialId);

    const coseKey = decodeCbor(authData.slice(55 + idLength)) as Map<Cbor, Cbor>;
    expect([...coseKey.keys()]).toEqual([1, 3, -1, -2, -3]);
    expect(coseKey.get(1)).toBe(2);
    expect(coseKey.get(3)).toBe(-7);
    expect(coseKey.get(-1)).toBe(1);
    const spki = await crypto.subtle.importKey(
      "spki",
      bytes(credential.publicKey) as BufferSource,
      { name: "ECDSA", namedCurve: "P-256" },
      true,
      ["verify"],
    );
    const point = new Uint8Array(await crypto.subtle.exportKey("raw", spki));
    expect(coseKey.get(-2)).toEqual(point.slice(1, 33));
    expect(coseKey.get(-3)).toEqual(point.slice(33));
    expect(credential.algorithm).toBe(-7);
  });

  it("puts the frame's origin, the challenge and the create type in the client data", async () => {
    const { credential } = await createPasskey({
      request: REQUEST,
      rpId: "example.com",
      origin: "https://login.example.com",
    });

    const clientData = JSON.parse(new TextDecoder().decode(bytes(credential.clientDataJSON)));
    expect(clientData).toEqual({
      type: "webauthn.create",
      challenge: REQUEST.challenge,
      origin: "https://login.example.com",
      crossOrigin: false,
    });
  });

  it("saves the private key that signs for the attested public key, and no key in the response", async () => {
    const now = new Date("2026-12-12T10:00:00.000Z");
    const { record, credential } = await createPasskey(
      { request: REQUEST, rpId: "example.com", origin: "https://example.com" },
      now,
    );

    expect(record).toMatchObject({
      type: "passkey",
      title: "Example",
      rpId: "example.com",
      credentialId: credential.credentialId,
      userHandle: REQUEST.userId,
      userName: "alice@example.com",
      displayName: "Alice",
      signCount: 0,
      credentialCreatedAt: now.toISOString(),
    });
    const privateKey = (record as { privateKey: string }).privateKey;
    expect(JSON.stringify(credential)).not.toContain(privateKey);

    const signer = await crypto.subtle.importKey(
      "pkcs8",
      fromBase64(privateKey) as BufferSource,
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["sign"],
    );
    const verifier = await crypto.subtle.importKey(
      "spki",
      bytes(credential.publicKey) as BufferSource,
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"],
    );
    const message = new TextEncoder().encode("assertion");
    const algorithm = { name: "ECDSA", hash: "SHA-256" };
    const signature = await crypto.subtle.sign(algorithm, signer, message);
    expect(await crypto.subtle.verify(algorithm, verifier, signature, message)).toBe(true);
  });

  it("titles a passkey without a site name by its rpId, and makes a new credential each time", async () => {
    const input = {
      request: { ...REQUEST, rpName: " ", userDisplayName: "" },
      rpId: "example.com",
      origin: "https://example.com",
    };
    const [one, two] = await Promise.all([createPasskey(input), createPasskey(input)]);

    expect(one.record).toMatchObject({ title: "example.com" });
    expect(one.record).not.toHaveProperty("displayName");
    expect(one.credential.credentialId).not.toBe(two.credential.credentialId);
  });
});

describe("holdsExcluded", () => {
  const records = [passkeyRecord({ rpId: "example.com", credentialId: "q0VTn8kq3vL0Yb2dE5xwRg" })];

  it("finds an excluded credential the vault holds for the rpId, padded or not", () => {
    expect(holdsExcluded(records, "example.com", ["q0VTn8kq3vL0Yb2dE5xwRg"])).toBe(true);
    expect(holdsExcluded(records, "example.com", ["q0VTn8kq3vL0Yb2dE5xwRg=="])).toBe(true);
  });

  it("ignores another rpId's credential and ids the vault doesn't hold", () => {
    expect(holdsExcluded(records, "other.com", ["q0VTn8kq3vL0Yb2dE5xwRg"])).toBe(false);
    expect(holdsExcluded(records, "example.com", ["AAAA"])).toBe(false);
    expect(holdsExcluded(records, "example.com", [])).toBe(false);
  });
});
