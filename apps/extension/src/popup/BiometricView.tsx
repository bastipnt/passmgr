import { Button } from "@repo/ui/components/Button";
import { FieldError } from "@repo/ui/components/Field";
import { logError } from "@repo/util";
import { ArrowLeftIcon, FingerprintPatternIcon } from "lucide-react";
import { useState } from "react";
import type { PopupReply, VaultStatus } from "../shared/protocol";
import {
  type BiometricAction,
  enrollWithBiometric,
  openPromptWindow,
  promptsInWindow,
  unlockWithBiometric,
} from "./biometric";
import { IconButton } from "./IconButton";
import type { Send } from "./Popup";

const UNLOCK_FAILED = "Touch ID didn't unlock. Try again or use your password.";
const ENROLL_FAILED = "Touch ID couldn't be set up. Try again.";

function activeLabel(status: VaultStatus) {
  return status.profiles.find((profile) => profile.profileId === status.activeProfileId)?.label;
}

/** Runs one biometric action from a click; `ok` decides whether its reply did it. */
function useBiometricRun(failed: string) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  async function run(
    action: () => Promise<PopupReply | undefined>,
    ok: (reply: PopupReply) => boolean,
  ): Promise<boolean> {
    setBusy(true);
    setError(undefined);
    let done = false;
    try {
      const reply = await action();
      done = reply !== undefined && !reply.error && ok(reply);
    } catch (e) {
      logError("Biometric prompt failed", e);
    }
    setBusy(false);
    if (!done) setError(failed);
    return done;
  }
  return { busy, error, run };
}

const unlocked = (reply: PopupReply) => reply.status.unlocked;
const enrolled = (reply: PopupReply) => reply.status.biometric === true;

/** The locked popup's Touch ID unlock of a profile; on Firefox it opens the popout window. */
export function BiometricUnlockButton({ profileId, send }: { profileId: string; send: Send }) {
  const { busy, error, run } = useBiometricRun(UNLOCK_FAILED);
  function unlock() {
    if (promptsInWindow()) {
      void openPromptWindow({ kind: "unlock", profileId });
      return;
    }
    void run(() => unlockWithBiometric(send, profileId), unlocked);
  }
  return (
    <>
      <Button type="button" variant="outline" disabled={busy} onClick={unlock}>
        <FingerprintPatternIcon />
        Unlock with Touch ID
      </Button>
      {error && <FieldError variant="box">{error}</FieldError>}
    </>
  );
}

/** Set up or remove the open profile's Touch ID unlock. */
export function BiometricView({
  status,
  send,
  onBack,
}: {
  status: VaultStatus;
  send: Send;
  onBack: () => void;
}) {
  const { busy, error, run } = useBiometricRun(ENROLL_FAILED);
  function enroll() {
    if (promptsInWindow()) {
      void openPromptWindow({ kind: "enroll" });
      return;
    }
    void run(() => enrollWithBiometric(send, activeLabel(status) ?? "passmgr"), enrolled);
  }
  return (
    <main className="flex flex-col gap-3 p-3">
      <header className="flex items-center gap-2">
        <IconButton label="Back" icon={<ArrowLeftIcon />} onClick={onBack} />
        <h1 className="font-bold font-display text-lg">Touch ID</h1>
      </header>
      {status.biometric ? (
        <>
          <p className="text-sm">
            Touch ID unlocks this profile in the extension. Without a server session until you
            unlock with your password.
          </p>
          <Button
            type="button"
            variant="outline"
            onClick={() => void send({ type: "removeBiometric" })}
          >
            Remove Touch ID unlock
          </Button>
        </>
      ) : (
        <>
          <p className="text-sm">Unlock this profile in the extension with Touch ID.</p>
          <Button type="button" disabled={busy} onClick={enroll}>
            Set up Touch ID
          </Button>
        </>
      )}
      {error && <FieldError variant="box">{error}</FieldError>}
    </main>
  );
}

/**
 * The popout window (Firefox): the prompt needs a window that stays open. One click runs it (the
 * permission request and the prompt want a user action); it closes once done.
 */
export function BiometricWindow({
  action,
  status,
  send,
}: {
  action: BiometricAction;
  status: VaultStatus;
  send: Send;
}) {
  const enroll = action.kind === "enroll";
  const { busy, error, run } = useBiometricRun(enroll ? ENROLL_FAILED : UNLOCK_FAILED);
  async function start() {
    const done = enroll
      ? await run(() => enrollWithBiometric(send, activeLabel(status) ?? "passmgr"), enrolled)
      : await run(() => unlockWithBiometric(send, action.profileId), unlocked);
    if (done) window.close();
  }
  return (
    <main className="flex flex-col gap-3 p-3">
      <h1 className="font-bold font-display text-lg">passmgr</h1>
      {enroll && !status.unlocked ? (
        <p className="text-sm">Unlock passmgr first, then set up Touch ID.</p>
      ) : (
        <Button type="button" disabled={busy} onClick={() => void start()}>
          <FingerprintPatternIcon />
          {enroll ? "Set up Touch ID" : "Unlock with Touch ID"}
        </Button>
      )}
      {error && <FieldError variant="box">{error}</FieldError>}
    </main>
  );
}
