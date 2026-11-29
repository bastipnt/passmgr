import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildExtension } from "./bundle.ts";
import { BROWSERS, ENTRY, needsOffscreen } from "./manifest.ts";
import { readZip } from "./read-zip.ts";

// Every fixture entry imports one shared module, so the builds emit real code, chunks and page scripts.
const FIXTURE_SRC = path.join(import.meta.dirname, "fixtures/src");

let distDir: string;

beforeAll(async () => {
  distDir = await mkdtemp(path.join(tmpdir(), "passmgr-extension-"));
});

afterAll(async () => {
  await rm(distDir, { recursive: true, force: true });
});

describe.each(BROWSERS)("buildExtension(%s)", (browser) => {
  let files: Map<string, string>;

  beforeAll(async () => {
    const { zipPath } = await buildExtension(browser, distDir, "0.0.1", FIXTURE_SRC);
    files = readZip(await readFile(zipPath));
  });

  it("packs every file the manifest names", () => {
    const manifest = JSON.parse(files.get("manifest.json") ?? "null");
    const background = manifest.background.service_worker ?? manifest.background.scripts[0];
    const named = [background, manifest.action.default_popup, ...manifest.content_scripts[0].js];
    for (const name of named) expect(files.has(name), name).toBe(true);
  });

  it("builds the offscreen document only where the background has no DOM", () => {
    expect(files.has(ENTRY.offscreen)).toBe(needsOffscreen(browser));
  });

  it("emits the content script as one self-contained IIFE, not a module", () => {
    const content = files.get(ENTRY.content) ?? "";
    expect(content).toMatch(/^\(function\b/);
    expect(content).toContain("fixture:");
    expect(content).not.toMatch(/\b(import|export)\b/);
  });

  it("links pages only to files inside the package", () => {
    const pages = [...files.keys()].filter((name) => name.endsWith(".html"));
    expect(pages).toContain(ENTRY.popup);
    for (const page of pages) {
      const html = files.get(page) ?? "";
      const refs = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map(([, ref = ""]) => ref);
      expect(refs.filter((ref) => ref.endsWith(".js")).length, page).toBeGreaterThan(0);
      expect(refs.filter((ref) => ref.startsWith("/chunks/")).length, page).toBeGreaterThan(0);
      for (const ref of refs) {
        expect(ref, page).toMatch(/^\//);
        expect(files.has(ref.slice(1)), `${page} -> ${ref}`).toBe(true);
      }
    }
  });
});
