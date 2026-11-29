import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { build, type InlineConfig } from "vite";
import { type Browser, createManifest, ENTRY, needsOffscreen } from "./manifest.ts";
import { zipDirectory } from "./zip.ts";

const SRC = path.resolve(import.meta.dirname, "../src");

function pagesConfig(browser: Browser, src: string, outDir: string): InlineConfig {
  const input: Record<string, string> = {
    background: path.join(src, "background/index.ts"),
    popup: path.join(src, ENTRY.popup),
  };
  if (needsOffscreen(browser)) input.offscreen = path.join(src, ENTRY.offscreen);

  return {
    configFile: false,
    root: src,
    publicDir: false,
    logLevel: "warn",
    build: {
      outDir,
      emptyOutDir: true,
      // Extension pages load every chunk from the package itself; the preload polyfill only adds code.
      modulePreload: { polyfill: false },
      rolldownOptions: {
        input,
        output: {
          entryFileNames: "[name].js",
          chunkFileNames: "chunks/[name]-[hash].js",
          assetFileNames: "assets/[name]-[hash][extname]",
        },
      },
    },
  };
}

// Content scripts are classic scripts in both browsers (no ES modules): one self-contained IIFE.
function contentConfig(src: string, outDir: string): InlineConfig {
  return {
    configFile: false,
    root: src,
    publicDir: false,
    logLevel: "warn",
    build: {
      outDir,
      emptyOutDir: false,
      rolldownOptions: {
        input: { content: path.join(src, "content/index.ts") },
        output: { format: "iife", entryFileNames: ENTRY.content },
      },
    },
  };
}

/**
 * Builds the unpacked extension into distDir/<browser> and packs it as distDir/passmgr-<browser>.zip.
 * src is the entry tree (src/ by default; the bundle test passes a fixture tree with real imports).
 */
export async function buildExtension(
  browser: Browser,
  distDir: string,
  version: string,
  src: string = SRC,
): Promise<{ outDir: string; zipPath: string }> {
  const outDir = path.join(distDir, browser);
  const zipPath = path.join(distDir, `passmgr-${browser}.zip`);

  await mkdir(distDir, { recursive: true });
  await build(pagesConfig(browser, src, outDir));
  await build(contentConfig(src, outDir));
  await writeFile(
    path.join(outDir, "manifest.json"),
    `${JSON.stringify(createManifest(browser, version), null, 2)}\n`,
  );
  await zipDirectory(outDir, zipPath);
  return { outDir, zipPath };
}
