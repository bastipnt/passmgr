// Manage users and invites of a running server. Run inside the server container:
//   docker compose -f docker-compose.prod.yml --env-file .env.production exec server \
//     bun apps/server/scripts/admin.ts <command>
// Commands: `admin.ts help`; docs/ops/deploy.md (Admin CLI).

import { db } from "@repo/db";
import { jsonLog, runAdmin } from "../src/admin/cli";
import { redis } from "../src/redis";

try {
  process.exitCode = await runAdmin(
    process.argv.slice(2),
    { out: (line) => console.log(line), err: (line) => console.error(line) },
    jsonLog((line) => console.error(line)),
  );
} finally {
  await redis.quit();
  await db.$client.end();
}
