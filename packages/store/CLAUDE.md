# packages/store — local (on-device) DB

```bash
pnpm --filter @repo/store migrations:generate   # after editing src/schema/tables.ts
pnpm --filter @repo/store test:browser          # web driver on real SQLocal (Vitest browser mode, Chromium)
```

One SQLite database **per profile** (`Vault`) plus a device-level profile registry (`ProfileStore`,
`src/profiles.ts`; ADR 0001 D2, amended 2026-10-07). Drizzle (sqlite) schema in `src/schema/tables.ts`
(profile DB) and `src/schema/registry-tables.ts` (registry, no key material). `ProfileStore` keeps an opened `Vault` until
`close` / `remove`, so a profile is never open twice; `remove` deletes the profile's database file. drizzle-kit writes `drizzle/` and
`drizzle-registry/`, bundled into `src/migrations.generated.ts` / `src/registry-migrations.generated.ts`
(never edit either by hand; a test fails if they drift). A migration's version is its position in the
sorted folder list, so `test/migrations.test.ts` pins the applied names: append the new one there, and regenerate
(newer timestamp) a migration from an older branch that would sort before it. Our own runner (`src/migrations.ts`,
`PRAGMA user_version`) applies them. Queries go through
`drizzle-orm/sqlite-proxy` over `SqlDriver` (array rows). **Never use Drizzle's `db.transaction()`**:
it can't isolate a proxied connection. Use `SqlDriver.transaction` (`Vault.transaction`).
Filter pending versions with `isPending` (`tables.ts`), not `eq(records.syncState, "pending")`: SQLite only uses the
partial index `records_pending_idx` when the query repeats its literal condition (`test/query-plans.test.ts`).
Drivers: `src/drivers/web.ts` (sqlocal, OPFS), `native.ts` (expo-sqlite), `ipc.ts` (the desktop app's native
SQLite over an `invoke` function, no Tauri dependency; its blob / bigint encoding is apps/desktop/CLAUDE.md, Databases).
The native and IPC drivers serialize every query and transaction per database through a `createLock` lock: their
transactions are statements on one connection. `test/node-sqlite-driver.ts` has `createFakeIpcTransport`, the
desktop app's commands on node:sqlite, for `test/ipc-driver.test.ts`.
The web driver leans on SQLocal internals (`src/drivers/web.ts`); `test/browser/` covers its transactions, so run
it when bumping `sqlocal`.

What a device copy exposes: `docs/security/threat-model-inputs.md` — keep it current when on-device storage or key
caching changes.
