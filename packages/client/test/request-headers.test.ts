import { describe, expect, it, vi } from "vitest";
import { generateAuthHeaders } from "../src/util/headers";
import { requestHeaders } from "../src/util/request-headers";

vi.mock("../src/util/headers", () => ({
  generateAuthHeaders: vi.fn(async () => ({ "x-session-id": "session" })),
}));

const op = (path: string) => ({ path }) as Parameters<typeof requestHeaders>[0];

describe("requestHeaders", () => {
  it.each(["clientError.send", "clientError.report"])("sends no session with %s", async (path) => {
    expect(await requestHeaders(op(path), "Firefox on macOS")).toEqual({});
    expect(generateAuthHeaders).not.toHaveBeenCalled();
  });

  it("signs every other call", async () => {
    expect(await requestHeaders(op("record.push"))).toEqual({ "x-session-id": "session" });
  });
});
