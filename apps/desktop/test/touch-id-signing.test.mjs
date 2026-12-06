import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { touchIdEntitlements, touchIdSigningConfig } from "../scripts/touch-id-signing.mjs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const { identifier } = JSON.parse(read("../src-tauri/tauri.conf.json"));

test("a build without a provisioning profile signs as before (no Touch ID)", () => {
  assert.equal(touchIdSigningConfig({ teamId: "ABCDE12345" }, "/e.plist"), undefined);
  assert.equal(touchIdSigningConfig({ teamId: "ABCDE12345", profile: " " }, "/e.plist"), undefined);
});

test("a profile signs with the entitlements and embeds the profile", () => {
  assert.deepEqual(
    touchIdSigningConfig({ teamId: "ABCDE12345", profile: "/p.provisionprofile" }, "/e.plist"),
    {
      bundle: {
        macOS: {
          entitlements: "/e.plist",
          files: { "embedded.provisionprofile": "/p.provisionprofile" },
        },
      },
    },
  );
});

test("a profile needs the team id", () => {
  for (const teamId of [undefined, "", "abcde12345", "ABCDE1234", "ABCDE12345; rm"]) {
    assert.throws(
      () => touchIdSigningConfig({ teamId, profile: "/p" }, "/e.plist"),
      /APPLE_TEAM_ID/,
    );
  }
});

test("the entitlements name the app's identifier as its application identifier and keychain group", () => {
  const plist = touchIdEntitlements("ABCDE12345", identifier);
  const appId = `ABCDE12345.${identifier}`;
  assert.match(
    plist,
    new RegExp(`<key>com.apple.application-identifier</key>\\s*<string>${appId}</string>`),
  );
  assert.match(
    plist,
    new RegExp(`<key>keychain-access-groups</key>\\s*<array>\\s*<string>${appId}</string>`),
  );
});

test("the release passes the profile from its secret", () => {
  const release = read("../../../.github/workflows/release.yml");
  assert.match(
    release,
    /APPLE_PROVISIONING_PROFILE: \$\{\{ secrets\.APPLE_PROVISIONING_PROFILE \}\}/,
  );
  assert.match(release, /PASSMGR_PROVISIONING_PROFILE=/);
});
