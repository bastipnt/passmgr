import { CLIPBOARD_CLEAR_PREFERENCE, useGeneratorDefaults } from "@repo/client";
import {
  type GeneratorMode,
  generatePassphrase,
  generatePassword,
  PASSPHRASE_WORDS_RANGE,
  PASSWORD_LENGTH_RANGE,
  type PassphraseOptions,
  PasswordGeneratorError,
  type PasswordOptions,
} from "@repo/crypto";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { copyText } from "./clipboard";
import type { Send } from "./Popup";

type Notice = { text: string; alert?: boolean };

const MODES: { value: GeneratorMode; label: string }[] = [
  { value: "password", label: "Password" },
  { value: "passphrase", label: "Passphrase" },
];

/**
 * The web app's generator, opened with the saved generator defaults (`useGeneratorDefaults`);
 * changes here are for this password only, as in the web app's generator sheet.
 */
export function GeneratorView({ send, onBack }: { send: Send; onBack: () => void }) {
  const defaults = useGeneratorDefaults();
  const [mode, setMode] = useState(defaults.mode);
  const [pwOpts, setPwOpts] = useState<PasswordOptions>(defaults.pwOpts);
  const [phOpts, setPhOpts] = useState<PassphraseOptions>(defaults.phOpts);
  const [generated, setGenerated] = useState("");
  const [notice, setNotice] = useState<Notice | null>(null);
  const lengthId = useId();

  // A passphrase waits for the word list: one started earlier mustn't land over a newer one.
  const latest = useRef(0);
  const regenerate = useCallback(async () => {
    const request = ++latest.current;
    let next = "";
    let error: string | null = null;
    try {
      next = mode === "password" ? generatePassword(pwOpts) : await generatePassphrase(phOpts);
    } catch (e) {
      if (!(e instanceof PasswordGeneratorError)) throw e;
      error = e.message;
    }
    if (request !== latest.current) return;
    setGenerated(next);
    setNotice(error ? { text: error, alert: true } : null);
  }, [mode, pwOpts, phOpts]);

  useEffect(() => {
    void regenerate();
  }, [regenerate]);

  async function copy() {
    if (!generated) return;
    // The background arms the clipboard clear before the password reaches the clipboard.
    if (!(await send({ type: "armClipboardClear" }))) return;
    if (!(await copyText(generated))) return setNotice({ text: "Couldn't copy.", alert: true });
    setNotice({ text: `Password copied. Clears in ${CLIPBOARD_CLEAR_PREFERENCE.fallback} s.` });
  }

  const isPassword = mode === "password";
  const range = isPassword ? PASSWORD_LENGTH_RANGE : PASSPHRASE_WORDS_RANGE;
  const length = isPassword ? pwOpts.length : phOpts.wordCount;
  function setLength(value: number) {
    if (isPassword) setPwOpts({ ...pwOpts, length: value });
    else setPhOpts({ ...phOpts, wordCount: value });
  }

  return (
    <main className="generator">
      <header>
        <button type="button" onClick={onBack}>
          Back
        </button>
        <h1>Generate password</h1>
      </header>
      <div className="segmented" role="group" aria-label="Kind">
        {MODES.map((option) => (
          <button
            key={option.value}
            type="button"
            aria-pressed={mode === option.value}
            onClick={() => setMode(option.value)}
          >
            {option.label}
          </button>
        ))}
      </div>
      <output className="generated" aria-label="Generated password">
        {generated}
      </output>
      <div className="field">
        <label htmlFor={lengthId}>
          {isPassword ? "Length" : "Words"}: {length}
        </label>
        <input
          id={lengthId}
          type="range"
          min={range.min}
          max={range.max}
          step={1}
          value={length}
          onChange={(event) => setLength(Number(event.target.value))}
        />
      </div>
      <div className="actions">
        <button type="button" onClick={() => void regenerate()}>
          Regenerate
        </button>
        <button type="button" className="primary" onClick={() => void copy()} disabled={!generated}>
          Copy
        </button>
      </div>
      {notice && (
        <p role={notice.alert ? "alert" : "status"} className={notice.alert ? "error" : "notice"}>
          {notice.text}
        </p>
      )}
    </main>
  );
}
