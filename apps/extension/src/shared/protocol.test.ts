import { describe, expect, it } from "vitest";
import { isHostReply, isPopupMessage, isPopupRequest, isUnlockedChangedMessage } from "./protocol";

describe("isPopupRequest", () => {
  it.each([
    { type: "status" },
    { type: "lock" },
    { type: "signIn", email: "a@example.com", password: "pw" },
    { type: "signIn", email: "a@example.com", password: "pw", secondFactorCode: "123456" },
    { type: "unlock", profileId: "p1", password: "pw" },
    { type: "unlock", profileId: "p1", password: "pw", secondFactorCode: "123456" },
  ])("accepts %o", (request) => {
    expect(isPopupRequest(request)).toBe(true);
  });

  it.each([
    ["a host-only request", { type: "restore", unlocked: { profileId: "p1", bundle: {} } }],
    ["an unknown type", { type: "export" }],
    ["an inherited key as type", { type: "toString" }],
    ["a missing field", { type: "signIn", email: "a@example.com" }],
    ["a field of the wrong type", { type: "unlock", profileId: 1, password: "pw" }],
    ["a wrong code type", { type: "unlock", profileId: "p1", password: "pw", secondFactorCode: 1 }],
    ["an extra field", { type: "status", unlocked: { profileId: "p1", bundle: {} } }],
    ["no type", {}],
    ["not an object", "status"],
  ])("rejects %s", (_, request) => {
    expect(isPopupRequest(request)).toBe(false);
  });
});

describe("isPopupMessage", () => {
  it("rejects a restore sent through the popup channel", () => {
    const restore = {
      type: "restore",
      unlocked: { profileId: "p1", bundle: { accountKeyB64: "a" } },
    };
    expect(isPopupMessage({ target: "background", request: restore })).toBe(false);
    expect(isPopupMessage({ target: "background", request: { type: "lock" } })).toBe(true);
    expect(isPopupMessage({ target: "host", request: { type: "lock" } })).toBe(false);
  });
});

describe("host messages", () => {
  it("need the report sequence number", () => {
    const status = { unlocked: false, activeProfileId: null, profiles: [] };
    expect(isHostReply({ status, unlocked: null, seq: 0 })).toBe(true);
    expect(isHostReply({ status, unlocked: null })).toBe(false);
    expect(isUnlockedChangedMessage({ target: "background", unlockedChanged: null, seq: 1 })).toBe(
      true,
    );
    expect(isUnlockedChangedMessage({ target: "background", unlockedChanged: null })).toBe(false);
  });
});
