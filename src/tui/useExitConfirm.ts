import { useCallback, useEffect, useRef, useState } from "react";
import { EXIT_CONFIRM_MS, pressExitConfirm } from "./exitConfirm.js";

/**
 * Double Ctrl+C to leave the TUI. `arm()` on the first press shows the hint for
 * ~2 s; a second press inside that window calls `exit`. `disarm()` on any other key.
 */
export function useExitConfirm(exit: () => void): {
  armed: boolean;
  arm: () => void;
  disarm: () => void;
} {
  const [armed, setArmed] = useState(false);
  const armedAtRef = useRef<number | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTimer = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
  }, []);

  const disarm = useCallback(() => {
    if (armedAtRef.current == null) return;
    armedAtRef.current = null;
    clearTimer();
    setArmed(false);
  }, [clearTimer]);

  const arm = useCallback(() => {
    const result = pressExitConfirm(armedAtRef.current, Date.now());
    if (result.exit) {
      armedAtRef.current = null;
      clearTimer();
      exit();
      return;
    }
    armedAtRef.current = result.armedAt;
    clearTimer();
    setArmed(true);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      armedAtRef.current = null;
      setArmed(false);
    }, EXIT_CONFIRM_MS);
  }, [clearTimer, exit]);

  useEffect(() => clearTimer, [clearTimer]);

  return { armed, arm, disarm };
}
