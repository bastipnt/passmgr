// Builds and packs the extension for every browser. Usage: node scripts/build.ts
// EXTENSION_SERVER_URL: the server's tRPC URL (default: the local dev server).
import { readFile } from "node:fs/promises";
import path from "node:path";
import { buildExtension } from "./bundle.ts";
import { BROWSERS } from "./manifest.ts";

const DEV_SERVER_URL = "http://localhost:3000/trpc";

const root = path.resolve(import.meta.dirname, "..");
const { version } = JSON.parse(await readFile(path.join(root, "package.json"), "utf8")) as {
  version: string;
};
const serverUrl = process.env.EXTENSION_SERVER_URL || DEV_SERVER_URL;

for (const browser of BROWSERS) {
  const { zipPath } = await buildExtension(browser, path.join(root, "dist"), {
    version,
    serverUrl,
  });
  console.log(`${browser}: ${path.relative(root, zipPath)}`);
}
