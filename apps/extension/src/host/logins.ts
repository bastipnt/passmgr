import {
  loginAccountName,
  loginFitsPage,
  loginHosts,
  loginsForPage,
  matchRecords,
} from "@repo/client";
import { type DecryptedRecord, isRecordType } from "@repo/schema";
import type { Credentials, LoginItem, LoginList } from "../shared/protocol";

/** The most a list carries: the popup shows a short list, the search narrows it. */
export const LOGIN_LIST_LIMIT = 50;

type Login = Extract<DecryptedRecord, { type: "login" }>;

const isLogin = (record: DecryptedRecord): record is Login => isRecordType(record, "login");

const collator = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });
const byTitle = (a: Login, b: Login) => collator.compare(a.title, b.title);

function loginItem(record: Login, pageUrl: string | undefined): LoginItem {
  const username = loginAccountName(record);
  const [host] = loginHosts(record);
  return {
    recordId: record.recordId,
    title: record.title,
    ...(username && { username }),
    ...(host && { host }),
    ...(pageUrl !== undefined && { fitsPage: loginFitsPage(record, pageUrl) }),
  };
}

/**
 * The logins for the popup: those for the page at `pageUrl`, and the search's results (title,
 * then username or email, then tag; the web app's `matchRecords`), or all A–Z for no query.
 */
export function listLogins(
  records: readonly DecryptedRecord[],
  query: string,
  pageUrl?: string,
): LoginList {
  const logins = records.filter(isLogin);
  const text = query.trim();
  const suggested = pageUrl ? loginsForPage(logins, pageUrl).sort(byTitle) : [];
  const results = text
    ? matchRecords(logins, text).flatMap(({ record }) => (isLogin(record) ? [record] : []))
    : logins.sort(byTitle);
  return {
    suggested: suggested.slice(0, LOGIN_LIST_LIMIT).map((login) => loginItem(login, pageUrl)),
    results: results.slice(0, LOGIN_LIST_LIMIT).map((login) => loginItem(login, pageUrl)),
  };
}

/** A login's username (else its email) and password; undefined for any other record. */
export function loginCredentials(
  records: readonly DecryptedRecord[],
  recordId: string,
): Credentials | undefined {
  const record = records.find((own) => own.recordId === recordId);
  if (!record || !isLogin(record)) return undefined;
  return { username: loginAccountName(record) ?? "", password: record.password ?? "" };
}
