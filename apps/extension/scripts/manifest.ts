export const BROWSERS = ["chrome", "firefox"] as const;
export type Browser = (typeof BROWSERS)[number];

export const ENTRY = {
  background: "background.js",
  content: "content.js",
  popup: "popup/index.html",
  offscreen: "offscreen/index.html",
} as const;

/** Browsers that run the background as a DOM-less service worker and need an offscreen document. */
export function needsOffscreen(browser: Browser): boolean {
  return browser === "chrome";
}

/** The manifest.json for one browser; see apps/extension/CLAUDE.md for the MV3 differences. */
export function createManifest(browser: Browser, version: string): Record<string, unknown> {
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
  };

  if (browser === "chrome") {
    return {
      ...common,
      minimum_chrome_version: "116",
      background: { service_worker: ENTRY.background, type: "module" },
      permissions: ["offscreen"],
    };
  }
  return {
    ...common,
    background: { scripts: [ENTRY.background], type: "module" },
    permissions: [],
    browser_specific_settings: {
      gecko: { id: "passmgr@bastipnt", strict_min_version: "128.0" },
    },
  };
}
