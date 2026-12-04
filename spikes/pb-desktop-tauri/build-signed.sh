#!/usr/bin/env bash
# Builds the spike as a signed .app that can use passkeys in WKWebView: associated domain, provisioning profile,
# window on the hosted harness. Inputs are env vars so no team or domain is committed. See README "Signed build".
set -euo pipefail

: "${TEAM_ID:?Apple Team ID, e.g. ABCDE12345}"
: "${DOMAIN:?host serving apple-app-site-association and the harness, e.g. aasa.example.org}"
: "${BUNDLE_ID:?bundle id registered with the Associated Domains capability}"
: "${SIGNING_IDENTITY:?name from: security find-identity -v -p codesigning (or - for ad-hoc, build check only)}"

here=$(cd "$(dirname "$0")" && pwd)
profile="${PROFILE:-$here/signing/embedded.provisionprofile}"
gen="$here/generated"
# ?mode=developer makes macOS fetch the AASA file directly instead of via Apple's CDN (needs: sudo swcutil developer-mode -e true)
domain_entry="webcredentials:$DOMAIN${ASSOCIATED_DOMAIN_SUFFIX:-}"

if [ ! -f "$profile" ] && [ "${SKIP_PROFILE:-}" != 1 ]; then
  echo "missing provisioning profile: $profile (SKIP_PROFILE=1 builds an app that macOS will refuse to launch)" >&2
  exit 1
fi

rm -rf "$gen"
mkdir -p "$gen/icons" "$gen/hosting/.well-known"

sips -z 1024 1024 "$here/src-tauri/icons/icon.png" --out "$gen/icon-1024.png" >/dev/null
(cd "$here/src-tauri" && cargo tauri icon "$gen/icon-1024.png" --output "$gen/icons" >/dev/null)

cat > "$gen/hosting/.well-known/apple-app-site-association" <<JSON
{ "webcredentials": { "apps": ["$TEAM_ID.$BUNDLE_ID"] } }
JSON
cp "$here"/harness/index.html "$here"/harness/harness.js "$gen/hosting/"

cat > "$gen/entitlements.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>com.apple.application-identifier</key>
  <string>$TEAM_ID.$BUNDLE_ID</string>
  <key>com.apple.developer.team-identifier</key>
  <string>$TEAM_ID</string>
  <key>com.apple.developer.associated-domains</key>
  <array>
    <string>$domain_entry</string>
  </array>
</dict>
</plist>
PLIST

# The remote window needs its own capability for the keychain commands; read at build time, git-ignored.
cat > "$here/src-tauri/capabilities/remote.json" <<JSON
{
  "identifier": "remote",
  "description": "Spike: hosted harness window",
  "remote": { "urls": ["https://$DOMAIN/*"] },
  "permissions": ["core:default", "allow-keychain-set", "allow-keychain-get", "allow-keychain-delete"],
  "windows": ["main"]
}
JSON

files='{}'
if [ -f "$profile" ]; then files="{\"embedded.provisionprofile\": \"$profile\"}"; fi
cat > "$gen/overlay.json" <<JSON
{
  "identifier": "$BUNDLE_ID",
  "app": { "windows": [{ "label": "main", "title": "passmgr tauri spike (signed)", "width": 1000, "height": 800, "url": "https://$DOMAIN/" }] },
  "bundle": {
    "active": true,
    "targets": ["app"],
    "icon": ["$gen/icons/icon.icns", "$gen/icons/icon.png"],
    "macOS": { "entitlements": "$gen/entitlements.plist", "signingIdentity": "$SIGNING_IDENTITY", "files": $files }
  }
}
JSON

(cd "$here/src-tauri" && cargo tauri build --bundles app --config "$gen/overlay.json")

app="$here/src-tauri/target/release/bundle/macos/passmgr-spike.app"
echo
echo "app: $app"
codesign --verify --deep --strict "$app" && echo "signature ok"
codesign -d --entitlements - "$app" 2>/dev/null
echo "deploy $gen/hosting/ to https://$DOMAIN/ (AASA at /.well-known/apple-app-site-association), then: open \"$app\""
