import { ENTRY } from "../src/shared/entry.ts";

export { ENTRY };

export const BROWSERS = ["chrome", "firefox"] as const;
export type Browser = (typeof BROWSERS)[number];

/** Browsers that run the background as a DOM-less service worker and need an offscreen document. */
export function needsOffscreen(browser: Browser): boolean {
  return browser === "chrome";
}

// activeTab: the popup reads the current tab's URL; clipboardWrite: the vault host clears a copied
// password without focus.
const PERMISSIONS = ["storage", "alarms", "activeTab", "clipboardWrite"];

const WEB_PAGES = ["https://*/*", "http://*/*"];

// SQLite (SQLocal) and Argon2 (hash-wasm) compile WebAssembly; MV3 allows nothing looser.
export const EXTENSION_PAGES_CSP = "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'";

/**
 * The manifest.json for one browser; see apps/extension/CLAUDE.md for the MV3 differences.
 * `serverUrl`: the server's tRPC URL, whose origin the extension may fetch from.
 */
export function createManifest(
  browser: Browser,
  version: string,
  serverUrl: string,
): Record<string, unknown> {
  const common = {
    manifest_version: 3,
    name: "passmgr",
    version,
    description: "Zero-knowledge password manager",
    action: { default_popup: ENTRY.popup },
    content_scripts: [
      {
        matches: WEB_PAGES,
        js: [ENTRY.content],
        run_at: "document_idle",
        // Sign-in forms in iframes get the inline menu too; each frame matches its own origin.
        all_frames: true,
      },
    ],
    // The inline menu and the save prompt are framed into web pages; nothing else is reachable from them.
    web_accessible_resources: [{ resources: [ENTRY.menu, ENTRY.save], matches: WEB_PAGES }],
    host_permissions: [`${new URL(serverUrl).origin}/*`],
    content_security_policy: { extension_pages: EXTENSION_PAGES_CSP },
  };

  if (browser === "chrome") {
    return {
      ...common,
      // 120: alarms fire after 30 s (the clipboard clear); before, after 1 min at the earliest.
      minimum_chrome_version: "120",
      background: { service_worker: ENTRY.background, type: "module" },
      permissions: ["offscreen", ...PERMISSIONS],
    };
  }
  return {
    ...common,
    background: { scripts: [ENTRY.background], type: "module" },
    permissions: PERMISSIONS,
    browser_specific_settings: {
      gecko: { id: "passmgr@bastipnt", strict_min_version: "128.0" },
    },
  };
}
