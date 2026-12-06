import {
  AUTO_LOCK_PREFERENCE,
  SessionContext,
  useChoicePreference,
  useShortcut,
} from "@repo/client";
import { useContext } from "react";
import { useIdleLock } from "@/hooks/use-idle-lock";
import { useLockVault } from "@/hooks/use-lock-vault";
import { useDesktopLock, useDesktopQuit } from "@/lib/desktop-shell";
import { SHORTCUTS } from "@/lib/shortcuts";

function UnlockedVaultLock() {
  const lockVault = useLockVault();
  const [autoLockMinutes] = useChoicePreference(AUTO_LOCK_PREFERENCE);

  useIdleLock(autoLockMinutes, lockVault);
  useDesktopLock(lockVault);
  useShortcut(SHORTCUTS.lockVault.key, lockVault, {
    description: SHORTCUTS.lockVault.description,
    allowInInput: true,
  });

  return null;
}

/** Idle lock, the lock shortcut and the desktop app's lock on close, on every route while the
 * vault is unlocked; the desktop quit's clipboard clear also while it is locked. */
export function VaultLock() {
  useDesktopQuit();
  const { vaultUnlocked } = useContext(SessionContext);
  return vaultUnlocked ? <UnlockedVaultLock /> : null;
}
