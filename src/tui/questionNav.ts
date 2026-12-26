import type { ChatTurn } from "../client/types.js";

export const QUESTION_NAV_HINT = "↑↓ select · Enter confirm · or type /answer <number>";

export type ActiveQuestion = {
  entryId: string;
  optionCount: number;
};

/**
 * The open question card the keyboard can answer: the newest open question with
 * options, but only while it is the last visible turn (nothing was said after it).
 */
export function activeQuestionAtBottom(turns: ChatTurn[]): ActiveQuestion | null {
  for (let i = turns.length - 1; i >= 0; i -= 1) {
    const turn = turns[i];
    if (!turn) continue;
    // Hidden activity markers (tool calls) do not count as something said after the card.
    if (turn.role === "tool") continue;
    const card = turn.card;
    if (
      card?.kind === "question" &&
      card.state === "open" &&
      card.options.length > 0 &&
      turn.entryId
    ) {
      return { entryId: turn.entryId, optionCount: card.options.length };
    }
    return null;
  }
  return null;
}

/** Move the focused option by `delta`, wrapping around the ends. */
export function moveQuestionFocus(index: number, count: number, delta: number): number {
  if (count <= 0) return 0;
  const current = Math.max(0, Math.min(index, count - 1));
  return (current + delta + count) % count;
}

const OPTION_START = /^ {0,2}(\d+)\.\s/;
const ANSWER_HINT = /^Type \/answer <number>\s*$/;

export type DecoratedCardLine = { text: string; focused: boolean };

/**
 * Decorate the rendered lines of the active question card: the focused option
 * (and its wrapped continuation rows) gets a `▸` marker, and the
 * "Type /answer <number>" line becomes the keyboard hint.
 */
export function decorateQuestionLines(lines: string[], focusIndex: number): DecoratedCardLine[] {
  let currentOption = -1;
  return lines.map((line) => {
    if (ANSWER_HINT.test(line)) {
      currentOption = -1;
      return { text: QUESTION_NAV_HINT, focused: false };
    }
    const start = OPTION_START.exec(line);
    if (start) {
      currentOption = Number(start[1]) - 1;
      if (currentOption === focusIndex) {
        return { text: `▸ ${line.replace(/^ {0,2}/, "")}`, focused: true };
      }
      return { text: line, focused: false };
    }
    // Wrapped continuation rows of a card are indented by wrapCard.
    if (currentOption >= 0 && currentOption === focusIndex && /^ {6}\S/.test(line)) {
      return { text: line, focused: true };
    }
    if (!/^ {6}/.test(line)) currentOption = -1;
    return { text: line, focused: false };
  });
}
