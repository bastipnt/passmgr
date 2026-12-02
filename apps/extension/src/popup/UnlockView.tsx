import { Button } from "@repo/ui/components/Button";
import { Field, FieldError, FieldLabel } from "@repo/ui/components/Field";
import { Input } from "@repo/ui/components/Input";
import { PaletteIcon } from "lucide-react";
import { type FormEvent, useId, useState } from "react";
import type { PopupReply, ProfileSummary, SignInError } from "../shared/protocol";
import { BiometricUnlockButton } from "./BiometricView";
import { relyingParty } from "./biometric";
import { IconButton } from "./IconButton";
import type { Send } from "./Popup";

const ERRORS: Record<SignInError, string> = {
  credentials: "Wrong email or password.",
  unreachable: "Can't reach the server.",
  throttled: "Too many attempts. Wait and try again.",
  second_factor_expired: "The two-factor step timed out. Try again.",
  second_factor_required: "Enter the code from your authenticator app.",
  second_factor_invalid: "That code didn't work.",
  failed: "That didn't work. Check your password.",
  wrong_account: "Can't add an account offline.",
};

const asksForCode = (error: SignInError | undefined) =>
  error === "second_factor_required" || error === "second_factor_invalid";

function TextField(props: {
  label: string;
  type?: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete?: string;
  autoFocus?: boolean;
  required?: boolean;
}) {
  const id = useId();
  return (
    <Field>
      <FieldLabel htmlFor={id}>{props.label}</FieldLabel>
      <Input
        id={id}
        type={props.type ?? "text"}
        value={props.value}
        onChange={(event) => props.onChange(event.target.value)}
        autoComplete={props.autoComplete}
        autoFocus={props.autoFocus}
        required={props.required ?? true}
      />
    </Field>
  );
}

/** One form for an unlock or a sign-in; asks for the two-factor code once the account wants one. */
function OpenForm({
  profile,
  send,
  autoFocus,
  biometric,
}: {
  profile?: ProfileSummary;
  send: Send;
  autoFocus: boolean;
  /** The profile has a Touch ID unlock. */
  biometric?: boolean;
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [ownError, setOwnError] = useState<SignInError>();

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    const secondFactorCode = code.trim() || undefined;
    const reply = await send(
      profile
        ? { type: "unlock", profileId: profile.profileId, password, secondFactorCode }
        : { type: "signIn", email, password, secondFactorCode },
    );
    setBusy(false);
    setOwnError(reply?.error);
    if (reply?.error === "second_factor_invalid") setCode("");
  }

  return (
    <form
      onSubmit={(event) => void submit(event)}
      aria-busy={busy}
      className="flex flex-col gap-3 rounded-xl border p-3"
    >
      {profile ? (
        <p className="font-semibold">{profile.label}</p>
      ) : (
        <TextField
          label="Email"
          type="email"
          value={email}
          onChange={setEmail}
          autoComplete="email"
        />
      )}
      <TextField
        label="Password"
        type="password"
        value={password}
        onChange={setPassword}
        autoComplete="current-password"
        autoFocus={autoFocus}
      />
      {asksForCode(ownError) && (
        <TextField
          label="Two-factor code"
          value={code}
          onChange={setCode}
          autoComplete="one-time-code"
          autoFocus
        />
      )}
      {ownError && <FieldError variant="box">{ERRORS[ownError]}</FieldError>}
      <Button type="submit" disabled={busy}>
        {profile ? "Unlock" : "Sign in"}
      </Button>
      {profile && biometric && <BiometricUnlockButton profileId={profile.profileId} send={send} />}
    </form>
  );
}

export function UnlockView({
  reply,
  send,
  onAppearance,
}: {
  reply: PopupReply;
  send: Send;
  onAppearance: () => void;
}) {
  const { profiles, activeProfileId } = reply.status;
  const [signingIn, setSigningIn] = useState(profiles.length === 0);
  const ordered = [...profiles].sort(
    (a, b) => Number(b.profileId === activeProfileId) - Number(a.profileId === activeProfileId),
  );

  return (
    <main className="flex flex-col gap-3 p-3">
      <header className="flex items-center justify-between gap-2">
        <h1 className="font-bold font-display text-xl">passmgr</h1>
        <IconButton label="Appearance" icon={<PaletteIcon />} onClick={onAppearance} />
      </header>
      {ordered.map((profile, index) => (
        <OpenForm
          key={profile.profileId}
          profile={profile}
          send={send}
          autoFocus={index === 0 && !signingIn}
          biometric={
            reply.status.biometric &&
            profile.profileId === activeProfileId &&
            relyingParty() !== null
          }
        />
      ))}
      {signingIn ? (
        <OpenForm send={send} autoFocus={profiles.length === 0} />
      ) : (
        <Button
          type="button"
          variant="link"
          className="self-start px-0"
          onClick={() => setSigningIn(true)}
        >
          Sign in to another account
        </Button>
      )}
    </main>
  );
}
