import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const conf = JSON.parse(read("../src-tauri/tauri.conf.json"));
const capabilityDir = new URL("../src-tauri/capabilities/", import.meta.url);
const capabilities = readdirSync(capabilityDir)
  .filter((name) => name.endsWith(".json"))
  .map((name) => JSON.parse(readFileSync(new URL(name, capabilityDir), "utf8")));

// The only Tauri API the web content may reach: its session in the keychain and SQL on its own databases.
// A new one is a security review.
const KEYCHAIN_COMMANDS = ["session_clear", "session_load", "session_store"];
const DATABASE_COMMANDS = ["db_close", "db_delete", "db_exists", "db_query"];
const COMMANDS = [...DATABASE_COMMANDS, ...KEYCHAIN_COMMANDS].sort();
const quoted = (list) => [...list.matchAll(/"(\w+)"/g)].map((match) => match[1]).sort();

test("the web content gets the keychain and database commands and nothing else", () => {
  assert.deepEqual(
    capabilities.map((capability) => capability.identifier),
    conf.app.security.capabilities,
  );
  for (const capability of capabilities) {
    assert.deepEqual(
      [...capability.permissions].sort(),
      COMMANDS.map((command) => `allow-${command.replaceAll("_", "-")}`),
      `${capability.identifier} grants other permissions`,
    );
    assert.equal(
      capability.remote,
      undefined,
      `${capability.identifier} opens IPC to a remote origin`,
    );
  }
  assert.notEqual(conf.app.withGlobalTauri, true);
});

test("the shell declares and handles exactly the granted commands, the web shell and the store call them", () => {
  assert.deepEqual(
    quoted(read("../src-tauri/build.rs").match(/commands = &\[([^\]]*)\]/)[1]),
    COMMANDS,
  );
  const handler = read("../src-tauri/src/main.rs").match(/generate_handler!\[([^\]]*)\]/)[1];
  assert.deepEqual(
    handler
      .split(",")
      .map((name) => name.trim())
      .filter(Boolean)
      .sort(),
    COMMANDS,
  );
  const web = read("../../web/src/lib/desktop-shell.ts");
  assert.deepEqual(
    [...new Set([...web.matchAll(/invoke(?:<[^>]+>)?\("(\w+)"/g)].map((match) => match[1]))].sort(),
    KEYCHAIN_COMMANDS,
  );
  const driver = read("../../../packages/store/src/drivers/ipc.ts");
  assert.deepEqual(
    [...new Set([...driver.matchAll(/\(this\.invoke, "(\w+)"/g)].map((match) => match[1]))].sort(),
    DATABASE_COMMANDS,
  );
});

test("the store's IPC driver tags blobs and big integers as the shell does", () => {
  const rust = read("../src-tauri/src/databases.rs");
  const driver = read("../../../packages/store/src/drivers/ipc.ts");
  for (const tag of ["BLOB_TAG", "BIGINT_TAG"]) {
    const value = (source, pattern) => source.match(pattern)?.[1];
    assert.equal(
      value(driver, new RegExp(`export const ${tag} = "([^"]+)";`)),
      value(rust, new RegExp(`pub const ${tag}: &str = "([^"]+)";`)),
    );
  }
});

test("the updater is the only plugin linked, its feed and key come from the build env", () => {
  const cargo = read("../src-tauri/Cargo.toml");
  assert.deepEqual(
    [...cargo.matchAll(/^(tauri-plugin-[\w-]+)\s*=/gm)].map((match) => match[1]),
    ["tauri-plugin-updater"],
  );
  // The web content never reaches the updater: the first test keeps its permissions out of the capability.
  const updater = conf.plugins.updater;
  assert.deepEqual(updater, { pubkey: "", requireSignedVersion: true });
  const env = [...read("../src-tauri/src/updates.rs").matchAll(/option_env!\(\s*"(\w+)"\s*\)/g)]
    .map((match) => match[1])
    .sort();
  assert.deepEqual(env, ["PASSMGR_UPDATER_ENDPOINT", "PASSMGR_UPDATER_PUBKEY"]);
  assert.deepEqual(
    quoted(read("../src-tauri/build.rs").match(/updater_env = \[([^\]]*)\]/)[1]),
    env,
  );
  const release = read("../../../.github/workflows/release.yml");
  for (const name of env) {
    assert.match(release, new RegExp(`^\\s+${name}: `, "m"), `release.yml does not set ${name}`);
  }
});

test("the native messaging host lets in the extension's gecko id and the Chrome ids of the build env", () => {
  const ids = read("../src-tauri/src/native_messaging/extension_ids.rs");
  const gecko = read("../../extension/scripts/manifest.ts").match(/gecko: \{ id: "([^"]+)"/)[1];
  assert.equal(ids.match(/pub const FIREFOX_EXTENSION_ID: &str = "([^"]+)";/)[1], gecko);
  const mod = read("../src-tauri/src/native_messaging/mod.rs");
  const env = [...mod.matchAll(/option_env!\(\s*"(\w+)"\s*\)/g)].map((match) => match[1]);
  assert.deepEqual(env, ["PASSMGR_CHROME_EXTENSION_IDS"]);
  const build = read("../src-tauri/build.rs");
  assert.match(build, /env::var\("PASSMGR_CHROME_EXTENSION_IDS"\)/);
  assert.match(build, /rerun-if-env-changed=PASSMGR_CHROME_EXTENSION_IDS"/);
  const release = read("../../../.github/workflows/release.yml");
  assert.match(release, /^\s+PASSMGR_CHROME_EXTENSION_IDS: /m, "release.yml does not set it");
  // The bundler ships every src/bin target next to the app, where the app looks for the host.
  const host = mod.match(/pub const HOST_BINARY: &str = "([^"]+)";/)[1];
  assert.ok(readdirSync(new URL("../src-tauri/src/bin/", import.meta.url)).includes(`${host}.rs`));
});

test("the window loads the bundled web build, not a hosted site", () => {
  assert.equal(conf.build.frontendDist, "../../web/dist");
  assert.equal(conf.build.devUrl, undefined);
  for (const window of conf.app.windows) assert.equal(window.url, undefined);
});

test("the web build always gets a server URL (the tRPC client throws without one)", () => {
  for (const command of [conf.build.beforeDevCommand.script, conf.build.beforeBuildCommand]) {
    assert.match(command, /VITE_SERVER_URL=\$\{VITE_SERVER_URL:-[^}]+\} /);
  }
});

// Plus the website icons host: the web app loads icons through its own /icons/ route (COEP require-corp),
// which tauri:// doesn't have, so the shell's web build fetches them from DuckDuckGo directly.
// Plus Tauri's IPC origins in connect-src, else invoke falls back to the slower postMessage bridge.
test("the CSP is the web app's (Caddyfile), plus the icons host and the IPC sources", () => {
  const web = read("../../../Caddyfile").match(/Content-Security-Policy "([^"]+)"/)[1];
  assert.equal(
    conf.app.security.csp,
    web
      .replace(/img-src ([^;]*);/, "img-src $1 https://icons.duckduckgo.com;")
      .replace(/connect-src ([^;]*);/, "connect-src $1 ipc: http://ipc.localhost;"),
  );
});

test("the shell sends the lock event the web app listens for", () => {
  const rust = read("../src-tauri/src/main.rs").match(/const LOCK_EVENT: &str = "([^"]+)";/)[1];
  const web = read("../../web/src/lib/desktop-shell.ts").match(
    /export const DESKTOP_LOCK_EVENT = "([^"]+)";/,
  )[1];
  assert.equal(rust, web);
});
