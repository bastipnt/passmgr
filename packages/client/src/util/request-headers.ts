import { DEVICE_NAME_HEADER } from "@repo/crypto";
import { generateAuthHeaders } from "./headers";

type Operation = Parameters<typeof generateAuthHeaders>[0];

export async function requestHeaders(op: Operation, deviceName?: string) {
  // Crash counts and error reports must not be tied to an account (ADR 0003).
  if (op.path.startsWith("clientError.")) return {};
  const headers = await generateAuthHeaders(op);
  // Header values are Latin-1 only; device names may not be.
  if (deviceName && op.path === "login.finishLogin") {
    headers[DEVICE_NAME_HEADER] = encodeURIComponent(deviceName);
  }
  return headers;
}
