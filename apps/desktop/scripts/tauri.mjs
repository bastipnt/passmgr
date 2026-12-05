// `cargo tauri <command> [args]`, with the server of VITE_SERVER_URL added to the CSP (the CSP is compiled in).
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { serverConfig } from "./server-origin.mjs";

const conf = JSON.parse(
  readFileSync(new URL("../src-tauri/tauri.conf.json", import.meta.url), "utf8"),
);
const merge = serverConfig(conf.app.security.csp, process.env.VITE_SERVER_URL);
const [command, ...args] = process.argv.slice(2);
const result = spawnSync(
  "cargo",
  ["tauri", command, ...(merge ? ["--config", JSON.stringify(merge)] : []), ...args],
  { stdio: "inherit", cwd: new URL("..", import.meta.url) },
);
process.exit(result.status ?? 1);
