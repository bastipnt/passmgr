import { PreferencesProvider } from "@repo/client";
import { useCallback, useEffect, useState } from "react";
import { preferences } from "../shared/preferences";
import type { PopupReply, PopupRequest } from "../shared/protocol";
import { GeneratorView } from "./GeneratorView";
import { LoginsView } from "./LoginsView";
import { UnlockView } from "./UnlockView";
import { askBackground } from "./vault-client";

/** Sends a request and shows its reply; `undefined` when the background didn't answer. */
export type Send = (request: PopupRequest) => Promise<PopupReply | undefined>;

export function Popup() {
  const [reply, setReply] = useState<PopupReply | null>(null);
  const [failed, setFailed] = useState(false);
  const [generating, setGenerating] = useState(false);

  const send = useCallback<Send>(async (request) => {
    try {
      const next = await askBackground(request);
      setFailed(false);
      setReply(next);
      return next;
    } catch {
      setFailed(true);
      return undefined;
    }
  }, []);

  useEffect(() => {
    void send({ type: "status" });
  }, [send]);

  if (failed && !reply)
    return <p role="alert">The extension didn't answer. Close the popup and try again.</p>;
  if (!reply) return <p aria-busy="true">Loading…</p>;
  return (
    <PreferencesProvider store={preferences}>
      {failed && <p role="alert">The extension didn't answer. Try again.</p>}
      {!reply.status.unlocked ? (
        <UnlockView reply={reply} send={send} />
      ) : generating ? (
        <GeneratorView send={send} onBack={() => setGenerating(false)} />
      ) : (
        <LoginsView status={reply.status} send={send} onGenerate={() => setGenerating(true)} />
      )}
    </PreferencesProvider>
  );
}
