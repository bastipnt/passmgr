import { db, usersTable } from "@repo/db";
import { ACCOUNT_DISABLED } from "@repo/schema";
import { TRPCError } from "@trpc/server";
import { eq } from "drizzle-orm";
import type { DbExecutor } from "../vault/access";

/** Whether an administrator disabled the account (`users.disabledAt`). False for no such user. */
export async function isUserDisabled(userId: string, tx: DbExecutor = db): Promise<boolean> {
  const [user] = await tx
    .select({ disabledAt: usersTable.disabledAt })
    .from(usersTable)
    .where(eq(usersTable.userId, userId));
  return user?.disabledAt != null;
}

/** FORBIDDEN `ACCOUNT_DISABLED`; only thrown once the caller proved they hold the account. */
export function accountDisabledError(): TRPCError {
  return new TRPCError({ code: "FORBIDDEN", message: ACCOUNT_DISABLED });
}
