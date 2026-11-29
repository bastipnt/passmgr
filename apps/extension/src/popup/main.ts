// A plain sign-in / unlock / lock form until the popup UI lands (PB-94).
import type { PopupReply, PopupRequest, SignInError } from "../shared/protocol";
import { askBackground } from "./vault-client";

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

const root = document.getElementById("root")!;

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function field(name: string, label: string, type = "text") {
  return el("label", {}, label, el("input", { name, type, required: name !== "code" }));
}

function form(fields: HTMLElement[], submit: string, toRequest: (data: FormData) => PopupRequest) {
  const node = el("form", {}, ...fields, el("button", { type: "submit" }, submit));
  node.addEventListener("submit", (event) => {
    event.preventDefault();
    void send(toRequest(new FormData(node)));
  });
  return node;
}

function text(data: FormData, name: string): string {
  const value = data.get(name);
  return typeof value === "string" ? value : "";
}
const code = (data: FormData) => text(data, "code").trim() || undefined;

function render({ status, error }: PopupReply) {
  const children: (Node | string)[] = [];
  if (error) children.push(el("p", { role: "alert" }, ERRORS[error]));
  if (status.unlocked) {
    const active = status.profiles.find((p) => p.profileId === status.activeProfileId);
    children.push(
      el("p", {}, `Unlocked: ${active?.label ?? ""} (${status.mode ?? ""})`),
      form([], "Lock", () => ({ type: "lock" })),
    );
  } else {
    for (const profile of status.profiles) {
      children.push(
        form(
          [
            el("p", {}, profile.label),
            field("password", "Password", "password"),
            field("code", "Two-factor code"),
          ],
          "Unlock",
          (data) => ({
            type: "unlock",
            profileId: profile.profileId,
            password: text(data, "password"),
            secondFactorCode: code(data),
          }),
        ),
      );
    }
    children.push(
      form(
        [
          field("email", "Email", "email"),
          field("password", "Password", "password"),
          field("code", "Two-factor code"),
        ],
        "Sign in",
        (data) => ({
          type: "signIn",
          email: text(data, "email"),
          password: text(data, "password"),
          secondFactorCode: code(data),
        }),
      ),
    );
  }
  root.replaceChildren(...children);
}

async function send(request: PopupRequest) {
  root.setAttribute("aria-busy", "true");
  try {
    render(await askBackground(request));
  } catch {
    root.replaceChildren(el("p", { role: "alert" }, "The extension didn't answer. Try again."));
  } finally {
    root.removeAttribute("aria-busy");
  }
}

void send({ type: "status" });
