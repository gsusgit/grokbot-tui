/** Window in which a second Ctrl+C confirms leaving the TUI. */
export const EXIT_CONFIRM_MS = 2000;

export const EXIT_CONFIRM_HINT = "Press Ctrl+C again to exit";

/** True when a previous Ctrl+C armed the exit and the window has not expired. */
export function exitConfirmActive(armedAt: number | null, now: number, windowMs = EXIT_CONFIRM_MS): boolean {
  return armedAt != null && now - armedAt >= 0 && now - armedAt <= windowMs;
}

/**
 * Ctrl+C pressed with nothing to clear: exit if already armed within the window,
 * otherwise arm it.
 */
export function pressExitConfirm(
  armedAt: number | null,
  now: number,
  windowMs = EXIT_CONFIRM_MS,
): { exit: boolean; armedAt: number | null } {
  if (exitConfirmActive(armedAt, now, windowMs)) return { exit: true, armedAt: null };
  return { exit: false, armedAt: now };
}
