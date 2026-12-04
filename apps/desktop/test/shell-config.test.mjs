import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const conf = JSON.parse(read("../src-tauri/tauri.conf.json"));
const capabilityDir = new URL("../src-tauri/capabilities/", import.meta.url);
const capabilities = readdirSync(capabilityDir)
  .filter((name) => name.endsWith(".json"))
  .map((name) => JSON.parse(readFileSync(new URL(name, capabilityDir), "utf8")));

test("the web content gets no Tauri permission", () => {
  assert.deepEqual(
    capabilities.map((capability) => capability.identifier),
    conf.app.security.capabilities,
  );
  for (const capability of capabilities) {
    assert.deepEqual(capability.permissions, [], `${capability.identifier} grants permissions`);
    assert.equal(
      capability.remote,
      undefined,
      `${capability.identifier} opens IPC to a remote origin`,
    );
  }
  assert.notEqual(conf.app.withGlobalTauri, true);
});

test("no filesystem or shell plugin is linked", () => {
  const cargo = read("../src-tauri/Cargo.toml");
  assert.doesNotMatch(cargo, /tauri-plugin-/);
});

test("the window loads the bundled web build, not a hosted site", () => {
  assert.equal(conf.build.frontendDist, "../../web/dist");
  assert.equal(conf.build.devUrl, undefined);
  for (const window of conf.app.windows) assert.equal(window.url, undefined);
});

test("the CSP is the web app's (Caddyfile)", () => {
  const web = read("../../../Caddyfile").match(/Content-Security-Policy "([^"]+)"/)[1];
  assert.equal(conf.app.security.csp, web);
});

test("the shell sends the lock event the web app listens for", () => {
  const rust = read("../src-tauri/src/main.rs").match(/const LOCK_EVENT: &str = "([^"]+)";/)[1];
  const web = read("../../web/src/lib/desktop-shell.ts").match(
    /export const DESKTOP_LOCK_EVENT = "([^"]+)";/,
  )[1];
  assert.equal(rust, web);
});
