import { CLIPBOARD_CLEAR_PREFERENCE, formatTotpToken, hostCoversPage } from "@repo/client";
import { useEffect, useState } from "react";
import type { CredentialsPurpose, LoginItem, LoginList, VaultStatus } from "../shared/protocol";
import { copyText } from "./clipboard";
import type { Send } from "./Popup";
import {
  canFill,
  currentPage,
  type FillOutcome,
  fillCodeOnPage,
  fillPage,
  type Page,
  requestFillAccess,
} from "./page";

const SEARCH_DELAY_MS = 120;

const FILL_FAILED: Record<Exclude<FillOutcome, "filled">, string> = {
  no_form: "No sign-in form found on this page.",
  moved: "The page changed. Open the popup again.",
  no_script: "Reload the page, then fill again.",
};

const NO_CODE_FIELD = "No one-time code field found on this page.";

type Notice = { text: string; alert?: boolean };

/** What a fill puts on the page: the login, or its current TOTP code (on a 2FA page). */
type FillKind = "login" | "code";

/** Why a fill of `login` on `page` needs the user's confirm (`fitsPage` is false). */
function mismatch(login: LoginItem, page: Page): string {
  if (login.host && hostCoversPage(login.host, page.host))
    return `${page.host} isn't secure (http), and ${login.title} was saved for a secure site.`;
  return login.host
    ? `${login.title} is saved for ${login.host}, not ${page.host}.`
    : `${login.title} has no website saved for ${page.host}.`;
}

function LoginRow({
  login,
  page,
  onFill,
  onCopy,
  onCopyCode,
}: {
  login: LoginItem;
  page: Page | null;
  onFill: (login: LoginItem, kind: FillKind) => void;
  onCopy: (login: LoginItem, field: "username" | "password") => void;
  onCopyCode: (login: LoginItem) => void;
}) {
  return (
    <li className="login">
      <div className="login-text">
        <span className="title">{login.title}</span>
        {(login.username ?? login.host) && (
          <span className="subtitle">{login.username ?? login.host}</span>
        )}
      </div>
      <div className="actions">
        {page && (
          <button type="button" className="primary" onClick={() => onFill(login, "login")}>
            Fill
          </button>
        )}
        {page && login.hasTotp && (
          <button
            type="button"
            onClick={() => onFill(login, "code")}
            aria-label={`Fill one-time code for ${login.title}`}
            title="Fill one-time code"
          >
            Fill code
          </button>
        )}
        <button
          type="button"
          onClick={() => onCopy(login, "username")}
          aria-label={`Copy username for ${login.title}`}
          title="Copy username"
        >
          User
        </button>
        <button
          type="button"
          onClick={() => onCopy(login, "password")}
          aria-label={`Copy password for ${login.title}`}
          title="Copy password"
        >
          Password
        </button>
        {login.hasTotp && (
          <button
            type="button"
            onClick={() => onCopyCode(login)}
            aria-label={`Copy one-time code for ${login.title}`}
            title="Copy one-time code"
          >
            Code
          </button>
        )}
      </div>
    </li>
  );
}

export function LoginsView({
  status,
  send,
  onGenerate,
}: {
  status: VaultStatus;
  send: Send;
  onGenerate: () => void;
}) {
  // undefined while the tab is read; null for a page that can't be filled.
  const [page, setPage] = useState<Page | null>();
  const [query, setQuery] = useState("");
  const [list, setList] = useState<LoginList | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [needsAccess, setNeedsAccess] = useState(false);
  const [confirming, setConfirming] = useState<{ login: LoginItem; kind: FillKind } | null>(null);

  useEffect(() => {
    currentPage().then(setPage, () => setPage(null));
  }, []);

  useEffect(() => {
    if (page === undefined) return;
    let stale = false;
    const timer = setTimeout(
      () => {
        void send({ type: "logins", query, ...(page && { pageUrl: page.url }) }).then((reply) => {
          if (!stale && reply?.logins) setList(reply.logins);
        });
      },
      query ? SEARCH_DELAY_MS : 0,
    );
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [page, query, send]);

  async function credentialsOf(login: LoginItem, purpose: CredentialsPurpose) {
    const reply = await send({ type: "credentials", recordId: login.recordId, purpose });
    if (!reply?.credentials && reply?.status.unlocked)
      setNotice({ text: "That login isn't in the vault anymore.", alert: true });
    return reply?.credentials;
  }

  async function copy(login: LoginItem, field: "username" | "password") {
    // The background arms the clipboard clear before it hands out a password.
    const credentials = await credentialsOf(
      login,
      field === "password" ? "copyPassword" : "copyUsername",
    );
    if (!credentials) return;
    const value = credentials[field];
    if (!value) return setNotice({ text: `This login has no ${field}.`, alert: true });
    if (!(await copyText(value))) return setNotice({ text: "Couldn't copy.", alert: true });
    const clears = CLIPBOARD_CLEAR_PREFERENCE.fallback;
    setNotice({
      text: field === "password" ? `Password copied. Clears in ${clears} s.` : "Username copied.",
    });
  }

  /** The login's current TOTP code; the host keeps its secret. */
  async function codeOf(login: LoginItem, purpose: "copy" | "fill") {
    const reply = await send({ type: "totp", recordId: login.recordId, purpose });
    if (!reply?.totp && reply?.status.unlocked)
      setNotice({ text: "Couldn't make a one-time code for this login.", alert: true });
    return reply?.totp;
  }

  async function copyCode(login: LoginItem) {
    // The background arms the clipboard clear before it hands out the code.
    const totp = await codeOf(login, "copy");
    if (!totp) return;
    if (!(await copyText(totp.code))) return setNotice({ text: "Couldn't copy.", alert: true });
    const clears = CLIPBOARD_CLEAR_PREFERENCE.fallback;
    setNotice({
      text: `Code ${formatTotpToken(totp.code)} copied, valid for ${totp.expiresIn} s. Clears in ${clears} s.`,
    });
  }

  /** Fills on a fitting website only; anything else needs the user's deliberate confirm. */
  async function fill(login: LoginItem, kind: FillKind, confirmed = false) {
    if (!page) return;
    if (!login.fitsPage && !confirmed) return setConfirming({ login, kind });
    setConfirming(null);
    if (!(await canFill(page))) return setNeedsAccess(true);
    let outcome: FillOutcome;
    if (kind === "code") {
      const totp = await codeOf(login, "fill");
      if (!totp) return;
      outcome = await fillCodeOnPage(page, totp.code);
    } else {
      const credentials = await credentialsOf(login, "fill");
      if (!credentials) return;
      outcome = await fillPage(page, credentials);
    }
    if (outcome === "filled") return window.close();
    const text = kind === "code" && outcome === "no_form" ? NO_CODE_FIELD : FILL_FAILED[outcome];
    setNotice({ text, alert: true });
  }

  function allowAccess() {
    if (!page) return;
    // First thing in the click: the browser shows its prompt only for a user action.
    requestFillAccess(page).then(
      (granted) => {
        setNeedsAccess(!granted);
        setNotice(granted ? { text: "Allowed. Reload the page, then fill." } : null);
      },
      () => setNotice({ text: "Couldn't ask for access to this site.", alert: true }),
    );
  }

  const active = status.profiles.find((profile) => profile.profileId === status.activeProfileId);
  const suggested = !query.trim() ? (list?.suggested ?? []) : [];
  const rowProps = {
    page: page ?? null,
    onFill: (login: LoginItem, kind: FillKind) => void fill(login, kind),
    onCopy: (login: LoginItem, field: "username" | "password") => void copy(login, field),
    onCopyCode: (login: LoginItem) => void copyCode(login),
  };

  return (
    <main className="logins">
      <header>
        <input
          type="search"
          aria-label="Search logins"
          placeholder="Search logins"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          autoFocus
        />
        <button type="button" onClick={onGenerate}>
          Generate
        </button>
        <button type="button" onClick={() => void send({ type: "lock" })}>
          Lock
        </button>
      </header>
      {needsAccess && page && (
        <div className="access" role="alert">
          <p>passmgr isn't allowed on {page.host}.</p>
          <button type="button" className="primary" onClick={allowAccess}>
            Allow on this site
          </button>
        </div>
      )}
      {confirming && page && (
        <div className="confirm" role="alertdialog" aria-label="Fill on this page?">
          <p>{mismatch(confirming.login, page)} Fill it anyway?</p>
          <div className="actions">
            <button type="button" onClick={() => setConfirming(null)}>
              Cancel
            </button>
            <button
              type="button"
              className="danger"
              onClick={() => void fill(confirming.login, confirming.kind, true)}
            >
              Fill anyway
            </button>
          </div>
        </div>
      )}
      {notice && (
        <p role={notice.alert ? "alert" : "status"} className={notice.alert ? "error" : "notice"}>
          {notice.text}
        </p>
      )}
      {suggested.length > 0 && page && (
        <section aria-label={`Suggested for ${page.host}`}>
          <h2>Suggested for {page.host}</h2>
          <ul>
            {suggested.map((login) => (
              <LoginRow key={login.recordId} login={login} {...rowProps} />
            ))}
          </ul>
        </section>
      )}
      {list && (
        <section aria-label={query.trim() ? "Results" : "All logins"}>
          <h2>{query.trim() ? "Results" : "All logins"}</h2>
          {list.results.length === 0 ? (
            <p className="empty">{query.trim() ? "No logins match." : "No logins yet."}</p>
          ) : (
            <ul>
              {list.results.map((login) => (
                <LoginRow key={login.recordId} login={login} {...rowProps} />
              ))}
            </ul>
          )}
        </section>
      )}
      <footer>{active?.label}</footer>
    </main>
  );
}
