// Touch ID's keychain item lives in the data protection keychain, which macOS opens only to an app signed with an
// application identifier that its embedded provisioning profile allows (apps/desktop/CLAUDE.md, Touch ID).

const TEAM_ID = /^[A-Z0-9]{10}$/;

/** The entitlements that let the app keep its Touch ID item: its application identifier and keychain group. */
export function touchIdEntitlements(teamId, identifier) {
  const appId = `${teamId}.${identifier}`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>com.apple.application-identifier</key>
  <string>${appId}</string>
  <key>com.apple.developer.team-identifier</key>
  <string>${teamId}</string>
  <key>keychain-access-groups</key>
  <array>
    <string>${appId}</string>
  </array>
</dict>
</plist>
`;
}

/**
 * The `--config` merge that signs with those entitlements and embeds the profile, or undefined without a
 * profile (`PASSMGR_PROVISIONING_PROFILE`): such a build has no Touch ID. The entitlements need the profile,
 * else macOS refuses to launch the app.
 */
export function touchIdSigningConfig({ teamId, profile }, entitlementsPath) {
  if (!profile?.trim()) return undefined;
  if (!TEAM_ID.test(teamId ?? ""))
    throw new Error("PASSMGR_PROVISIONING_PROFILE needs APPLE_TEAM_ID (the 10-character team id)");
  return {
    bundle: {
      macOS: {
        entitlements: entitlementsPath,
        files: { "embedded.provisionprofile": profile },
      },
    },
  };
}
