import {
  type Credentials,
  type FillReply,
  isExtensionPage,
  isFillMessage,
  type Sender,
} from "../shared/protocol";

const TEXT_TYPES = new Set(["text", "email", "tel", ""]);

function usable(input: HTMLInputElement): boolean {
  if (input.disabled || input.readOnly || input.type === "hidden") return false;
  const style = input.ownerDocument.defaultView?.getComputedStyle(input);
  return style?.display !== "none" && style?.visibility !== "hidden";
}

function inputs(scope: ParentNode): HTMLInputElement[] {
  return [...scope.querySelectorAll("input")].filter(usable);
}

const autocomplete = (input: HTMLInputElement) => input.autocomplete.toLowerCase();

function passwordField(scope: ParentNode): HTMLInputElement | undefined {
  const fields = inputs(scope).filter((input) => input.type === "password");
  // A sign-up or change form also has new-password fields: the current one is the sign-in's.
  return (
    fields.find((input) => autocomplete(input).includes("current-password")) ??
    fields.find((input) => !autocomplete(input).includes("new-password")) ??
    fields[0]
  );
}

/** The username field: `autocomplete="username"`, else the last text field before the password. */
function usernameField(
  scope: ParentNode,
  password: HTMLInputElement | undefined,
): HTMLInputElement | undefined {
  const fields = inputs(scope).filter((input) => TEXT_TYPES.has(input.type));
  const named = fields.find((input) => autocomplete(input).includes("username"));
  if (named || !password) return named ?? fields.find((input) => input.type === "email");
  return fields
    .filter((input) => input.compareDocumentPosition(password) & Node.DOCUMENT_POSITION_FOLLOWING)
    .at(-1);
}

/** Sets the value as typing would, so the page's own handlers (React and the like) see it. */
function setValue(input: HTMLInputElement, value: string) {
  const view = input.ownerDocument.defaultView;
  // The prototype's setter: a page may have shadowed the element's own `value` to track edits.
  if (!view || !Reflect.set(view.HTMLInputElement.prototype, "value", value, input))
    input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

/**
 * Fills one login into the page's sign-in form: the password field and the username next to it
 * (a form that asks for the username first gets that alone). False when it found no field.
 */
export function fillLogin(doc: Document, { username, password }: Credentials): boolean {
  const passwordInput = passwordField(doc);
  const scope = passwordInput?.form ?? doc;
  const usernameInput = usernameField(scope, passwordInput);
  if (usernameInput && username) setValue(usernameInput, username);
  if (passwordInput && password) setValue(passwordInput, password);
  return Boolean((usernameInput && username) || (passwordInput && password));
}

/** The extension's own identity, to tell its pages from a web page's scripts. */
export type Extension = { id: string; origin: string };

/**
 * The content script's one message: a fill from an extension page (never a web page's script),
 * for the origin the page still has (the tab may have navigated since the popup read it). Undefined
 * for any other message, so it gets no answer.
 */
export function handleFill(
  message: unknown,
  sender: Sender,
  extension: Extension,
  doc: Document,
): FillReply | undefined {
  if (!isFillMessage(message)) return undefined;
  if (!isExtensionPage(sender, extension.id, extension.origin)) return undefined;
  if (message.fill.origin !== doc.location.origin) return { filled: false, reason: "moved" };
  return fillLogin(doc, message.fill) ? { filled: true } : { filled: false, reason: "no_form" };
}
