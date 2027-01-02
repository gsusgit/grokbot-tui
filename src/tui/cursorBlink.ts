import { useEffect, useState } from "react";

/** Natural terminal blink cadence: ~530 ms visible, ~530 ms hidden. */
export const CURSOR_BLINK_MS = 530;
/** Stop blinking (stay solid) after this long with no typing or caret movement, saving idle CPU. */
export const CURSOR_BLINK_IDLE_MS = 10_000;

/**
 * How the prompt cursor cell is painted.
 * - "inverse": block cursor visible.
 * - "plain": block cursor hidden by the blink; the character (or the end-of-line
 *   space) stays in place with the normal prompt colours, so nothing shifts.
 * - "dim": the prompt cannot take input (loading / sending).
 */
export type CursorCellStyle = "inverse" | "plain" | "dim";

export function cursorCellStyle(canType: boolean, blinkOn: boolean): CursorCellStyle {
  if (!canType) return "dim";
  return blinkOn ? "inverse" : "plain";
}

/**
 * Blinking block cursor state. True while the cursor is in its visible phase.
 * Restarts (visible again) whenever `text` or `caret` changes, so the cursor
 * stays solid while typing, deleting or moving. Does not run a timer while
 * `active` is false, and clears its interval on unmount or when deps change.
 */
export function useCursorBlink(
  active: boolean,
  text: string,
  caret: number,
  idleMs = CURSOR_BLINK_IDLE_MS,
): boolean {
  const [on, setOn] = useState(true);
  useEffect(() => {
    setOn(true);
    if (!active) return;
    const id = setInterval(() => setOn((value) => !value), CURSOR_BLINK_MS);
    const idleTimer =
      idleMs > 0
        ? setTimeout(() => {
            clearInterval(id);
            setOn(true);
          }, idleMs)
        : null;
    return () => {
      clearInterval(id);
      if (idleTimer !== null) clearTimeout(idleTimer);
    };
  }, [active, text, caret, idleMs]);
  return active ? on : true;
}
