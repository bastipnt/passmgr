import type { strengthWorkerService as real } from "@repo/crypto/services/strength-worker-service";
import type { PasswordStrength } from "@repo/util";

/** Without a Worker (jsdom) zxcvbn loads and rates in the test's thread, past the limit under a
 * full run; for `vi.mock` of the strength worker service. Ratings: packages/crypto's tests. */
export function strengthWorkerStub(
  rate: (password: string) => PasswordStrength | null = () => null,
): typeof real {
  return { rate: async (password) => rate(password), terminate: () => undefined };
}

export const strengthWorkerService = strengthWorkerStub();
