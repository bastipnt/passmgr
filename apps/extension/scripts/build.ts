// Builds and packs the extension for every browser. Usage: node scripts/build.ts
import { readFile } from "node:fs/promises";
import path from "node:path";
import { buildExtension } from "./bundle.ts";
import { BROWSERS } from "./manifest.ts";

const root = path.resolve(import.meta.dirname, "..");
const { version } = JSON.parse(await readFile(path.join(root, "package.json"), "utf8")) as {
  version: string;
};

for (const browser of BROWSERS) {
  const { zipPath } = await buildExtension(browser, path.join(root, "dist"), version);
  console.log(`${browser}: ${path.relative(root, zipPath)}`);
}
