import { type FormEvent, useId, useState } from "react";
import type { PopupReply, ProfileSummary, SignInError } from "../shared/protocol";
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

function Field(props: {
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
    <div className="field">
      <label htmlFor={id}>{props.label}</label>
      <input
        id={id}
        type={props.type ?? "text"}
        value={props.value}
        onChange={(event) => props.onChange(event.target.value)}
        autoComplete={props.autoComplete}
        autoFocus={props.autoFocus}
        required={props.required ?? true}
      />
    </div>
  );
}

/** One form for an unlock or a sign-in; asks for the two-factor code once the account wants one. */
function OpenForm({
  profile,
  send,
  autoFocus,
}: {
  profile?: ProfileSummary;
  send: Send;
  autoFocus: boolean;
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
    <form onSubmit={(event) => void submit(event)} aria-busy={busy}>
      {profile ? (
        <p className="profile">{profile.label}</p>
      ) : (
        <Field label="Email" type="email" value={email} onChange={setEmail} autoComplete="email" />
      )}
      <Field
        label="Password"
        type="password"
        value={password}
        onChange={setPassword}
        autoComplete="current-password"
        autoFocus={autoFocus}
      />
      {asksForCode(ownError) && (
        <Field
          label="Two-factor code"
          value={code}
          onChange={setCode}
          autoComplete="one-time-code"
          autoFocus
        />
      )}
      {ownError && (
        <p role="alert" className="error">
          {ERRORS[ownError]}
        </p>
      )}
      <button type="submit" className="primary" disabled={busy}>
        {profile ? "Unlock" : "Sign in"}
      </button>
    </form>
  );
}

export function UnlockView({ reply, send }: { reply: PopupReply; send: Send }) {
  const { profiles, activeProfileId } = reply.status;
  const [signingIn, setSigningIn] = useState(profiles.length === 0);
  const ordered = [...profiles].sort(
    (a, b) => Number(b.profileId === activeProfileId) - Number(a.profileId === activeProfileId),
  );

  return (
    <main className="unlock">
      <h1>passmgr</h1>
      {ordered.map((profile, index) => (
        <OpenForm
          key={profile.profileId}
          profile={profile}
          send={send}
          autoFocus={index === 0 && !signingIn}
        />
      ))}
      {signingIn ? (
        <OpenForm send={send} autoFocus={profiles.length === 0} />
      ) : (
        <button type="button" className="link" onClick={() => setSigningIn(true)}>
          Sign in to another account
        </button>
      )}
    </main>
  );
}
