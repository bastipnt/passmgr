import { Button } from "@repo/ui/components/Button";
import { Spinner } from "@repo/ui/components/Spinner";
import { type MouseEvent, useEffect, useState } from "react";
import {
  askFrameOwnerToClose,
  PASSKEY_PROMPT_CLOSE,
  type PasskeyReply,
  type PasskeyRequest,
  type PasskeyView,
} from "../shared/protocol";
import { browserVisibility, useVisibleClick, type VisibilityDeps } from "../shared/visible-click";

type Send = (request: PasskeyRequest) => Promise<PasskeyReply | undefined>;

/** How often a locked prompt asks again, so it opens once the user unlocked from the toolbar. */
export const LOCKED_POLL_MS = 2_000;

const HIDDEN = "This prompt was covered or hidden. Make sure nothing covers it, then click again.";
const FAILED = "Couldn't save the passkey. Try again, or use the browser's passkey.";

const closePrompt = () => askFrameOwnerToClose(PASSKEY_PROMPT_CLOSE);

// A page can't script this extension-origin frame, so a trusted click here is the user's own.
const realClick = (event: MouseEvent) => event.nativeEvent.isTrusted;

const account = ({ userName, displayName }: PasskeyView) =>
  displayName && displayName !== userName ? `${displayName} (${userName})` : userName;

function question(state: "open" | "locked" | "exists", passkey: PasskeyView): string {
  if (state === "locked")
    return `Lutrel is locked. Unlock it from the toolbar button to save a passkey for ${passkey.rpId}.`;
  if (state === "exists")
    return `Lutrel already holds a passkey for ${passkey.rpId} for this account.`;
  const who = account(passkey);
  return `Save a passkey for ${passkey.rpId}${who ? ` as ${who}` : ""} in Lutrel?`;
}

/**
 * The passkey prompt, framed into the frame whose page asked to create a passkey (see
 * apps/extension/CLAUDE.md, Passkeys): saved on a click, or the browser's own passkey dialog.
 */
export function PasskeyPrompt({
  token,
  send,
  isRealClick = realClick,
  visibility = browserVisibility,
}: {
  token: string;
  send: Send;
  isRealClick?: (event: MouseEvent) => boolean;
  visibility?: VisibilityDeps;
}) {
  const [reply, setReply] = useState<PasskeyReply | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const shownLongEnough = useVisibleClick(reply?.state, visibility);
  const locked = reply?.state === "locked";

  useEffect(() => {
    let stale = false;
    const ask = () =>
      send({ type: "offer", token }).then(
        (answer) => {
          if (stale) return;
          if (!answer || answer.state === "gone") return closePrompt();
          setReply(answer);
        },
        () => {
          if (!stale) closePrompt();
        },
      );
    if (!locked) void ask();
    const timer = locked ? setInterval(() => void ask(), LOCKED_POLL_MS) : undefined;
    return () => {
      stale = true;
      clearInterval(timer);
    };
  }, [send, token, locked]);

  async function create(event: MouseEvent) {
    if (!isRealClick(event) || !shownLongEnough()) return;
    setBusy(true);
    setNotice(null);
    const answer = await send({ type: "create", token }).catch(() => undefined);
    setBusy(false);
    if (answer?.state === "gone") return closePrompt();
    if (answer?.state === "hidden") return setNotice(HIDDEN);
    setReply(answer ?? { state: "failed" });
  }

  async function end(event: MouseEvent, type: "native" | "cancel") {
    if (!isRealClick(event)) return;
    await send({ type, token }).catch(() => undefined);
    // The background has the content script close it; without an answer it closes itself.
    closePrompt();
  }

  if (!reply)
    return (
      <main className="flex h-full items-center justify-center p-3">
        <Spinner />
      </main>
    );
  if (reply.state === "created")
    return (
      <main className="flex h-full items-center justify-center p-3 text-sm">
        <p role="status">Passkey saved.</p>
      </main>
    );

  const browserButton = (
    <Button
      type="button"
      variant="link"
      size="sm"
      className="px-0"
      onClick={(event) => void end(event, "native")}
    >
      Use browser passkey instead
    </Button>
  );
  const state = reply.state === "open" || reply.state === "exists" || locked ? reply.state : null;

  return (
    <main className="flex flex-col gap-2 p-3 text-sm">
      {notice && (
        <p role="alert" className="text-destructive">
          {notice}
        </p>
      )}
      {state && "passkey" in reply ? (
        <p className="break-words" role={state === "open" ? undefined : "alert"}>
          {question(state, reply.passkey)}
        </p>
      ) : (
        <p role="alert">{FAILED}</p>
      )}
      <div className="flex items-center justify-between gap-2">
        {browserButton}
        <div className="flex gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={(event) => void end(event, "cancel")}
          >
            {state === "exists" ? "Close" : "Cancel"}
          </Button>
          {state === "open" && (
            <Button type="button" size="sm" disabled={busy} onClick={(event) => void create(event)}>
              Save passkey
            </Button>
          )}
        </div>
      </div>
    </main>
  );
}
