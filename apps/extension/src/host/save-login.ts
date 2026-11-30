import { loginAccountName, loginMatchesOrigin, newLoginValues, recordDataOf } from "@repo/client";
import { type DecryptedRecord, isRecordType, type RecordData } from "@repo/schema";
import type { OriginLogin, SaveOffer } from "../shared/protocol";

type Login = Extract<DecryptedRecord, { type: "login" }>;

const isLogin = (record: DecryptedRecord): record is Login => isRecordType(record, "login");

const collator = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });

/** The logins saved for exactly the login's origin with exactly its username (or none, for none). */
function matchingLogins(records: readonly DecryptedRecord[], login: OriginLogin): Login[] {
  return records
    .filter(isLogin)
    .filter(
      (record) =>
        loginMatchesOrigin(record, login.origin) &&
        (loginAccountName(record) ?? "") === login.username,
    )
    .sort((a, b) => collator.compare(a.title, b.title));
}

/**
 * What to offer for a login submitted on a page of `login.origin`: nothing when a matching login
 * holds that password already, or when the only matches are in vaults this user can't write;
 * the update of a writable match; else a new login.
 */
export function saveOffer(
  records: readonly DecryptedRecord[],
  login: OriginLogin,
  canWrite: (vaultId: string) => boolean,
): SaveOffer | undefined {
  const matches = matchingLogins(records, login);
  if (matches.some((record) => record.password === login.password)) return undefined;
  const writable = matches.find((record) => canWrite(record.vaultId));
  if (writable) return { kind: "update", recordId: writable.recordId, title: writable.title };
  return matches.length > 0 ? undefined : { kind: "save" };
}

/** A new login for the origin, titled by its host. */
export function newLoginData({ origin, username, password }: OriginLogin): RecordData {
  return {
    type: "login",
    title: "",
    ...newLoginValues(origin),
    ...(username && { username }),
    password,
  };
}

/** The login's next version: everything as it is, with the new password; undefined for another type. */
export function updatedLoginData(
  record: DecryptedRecord,
  password: string,
): RecordData | undefined {
  const data = recordDataOf(record);
  return data.type === "login" ? { ...data, password } : undefined;
}
