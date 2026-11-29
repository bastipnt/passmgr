import { ENTRY } from "../src/shared/entry.ts";

export { ENTRY };

export const BROWSERS = ["chrome", "firefox"] as const;
export type Browser = (typeof BROWSERS)[number];

/** Browsers that run the background as a DOM-less service worker and need an offscreen document. */
export function needsOffscreen(browser: Browser): boolean {
  return browser === "chrome";
}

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
        matches: ["https://*/*", "http://*/*"],
        js: [ENTRY.content],
        run_at: "document_idle",
      },
    ],
    host_permissions: [`${new URL(serverUrl).origin}/*`],
    content_security_policy: { extension_pages: EXTENSION_PAGES_CSP },
  };

  if (browser === "chrome") {
    return {
      ...common,
      minimum_chrome_version: "116",
      background: { service_worker: ENTRY.background, type: "module" },
      permissions: ["offscreen", "storage", "alarms"],
    };
  }
  return {
    ...common,
    background: { scripts: [ENTRY.background], type: "module" },
    permissions: ["storage", "alarms"],
    browser_specific_settings: {
      gecko: { id: "passmgr@bastipnt", strict_min_version: "128.0" },
    },
  };
}
