import assert from "node:assert/strict";
import { test } from "node:test";
import {
  clampCaret,
  composeDisplayLine,
  composeInnerHeight,
  deleteBackward,
  deleteForward,
  handleComposeKey,
  insertAt,
  layoutCompose,
  lineEndCaret,
  wordLeftCaret,
  wordRightCaret,
  lineStartCaret,
  moveCaret,
  moveCaretVertical,
  splitLineAtCaret,
  visibleComposeWindow,
} from "../src/tui/compose.ts";

test("insertAt places text at the caret, not the end", () => {
  assert.deepEqual(insertAt("abc", 1, "X"), { text: "aXbc", caret: 2 });
  assert.deepEqual(insertAt("", 0, "hi"), { text: "hi", caret: 2 });
});

test("deleteBackward and deleteForward act at the caret", () => {
  assert.deepEqual(deleteBackward("hello", 3), { text: "helo", caret: 2 });
  assert.deepEqual(deleteBackward("hello", 0), { text: "hello", caret: 0 });
  assert.deepEqual(deleteForward("hello", 1), { text: "hllo", caret: 1 });
  assert.deepEqual(deleteForward("hello", 5), { text: "hello", caret: 5 });
});

test("moveCaret and clamp stay in range", () => {
  assert.equal(moveCaret(1, 3, -1), 0);
  assert.equal(moveCaret(0, 3, -1), 0);
  assert.equal(moveCaret(2, 3, 1), 3);
  assert.equal(clampCaret(99, 2), 2);
});

test("layoutCompose wraps a long draft to the compose width", () => {
  const text = "abcdefghijklmnopqrst";
  const laid = layoutCompose(text, 20, 8);
  assert.deepEqual(laid.lines, ["abcdefgh", "ijklmnop", "qrst"]);
  assert.equal(laid.line, 2);
  assert.equal(laid.col, 4);
});

test("layoutCompose wraps at word boundaries, not mid-word", () => {
  const laid = layoutCompose("hello world", 11, 8);
  assert.deepEqual(laid.lines, ["hello", "world"]);
  assert.equal(laid.line, 1);
  assert.equal(laid.col, 5);
  const w = layoutCompose("hello world", 6, 8);
  assert.equal(w.line, 1);
  assert.equal(w.col, 0);
  const endOfHello = layoutCompose("hello world", 5, 8);
  assert.equal(endOfHello.line, 0);
  assert.equal(endOfHello.col, 5);
  const tight = layoutCompose("hello world", 11, 5);
  assert.equal(tight.lines[0], "hello");
  assert.equal(tight.lines[1], "world");
  assert.equal(
    tight.lines.some((line) => /hel$/.test(line) || /^lo /.test(line) || /wor$/.test(line)),
    false,
  );
});

test("caret at a wrap boundary sits on the next line", () => {
  const laid = layoutCompose("abcdefghij", 8, 8);
  assert.deepEqual(laid.lines, ["abcdefgh", "ij"]);
  assert.equal(laid.line, 1);
  assert.equal(laid.col, 0);
});

test("caret in the middle of a wrapped line maps to the right cell", () => {
  const laid = layoutCompose("abcdefghij", 10, 8);
  assert.equal(laid.line, 1);
  assert.equal(laid.col, 2);
  const cell = splitLineAtCaret(laid.lines[laid.line] ?? "", laid.col);
  assert.equal(cell.before, "ij");
  assert.equal(cell.cell, " ");
  assert.equal(cell.after, "");
});

test("insert then wrap keeps the caret on the typed character's cell", () => {
  const next = insertAt("abcdefgh", 3, "X");
  assert.deepEqual(next, { text: "abcXdefgh", caret: 4 });
  const laid = layoutCompose(next.text, next.caret, 8);
  assert.deepEqual(laid.lines, ["abcXdefg", "h"]);
  assert.equal(laid.line, 0);
  assert.equal(laid.col, 4);
  const cell = splitLineAtCaret(laid.lines[0] ?? "", laid.col);
  assert.equal(cell.before, "abcX");
  assert.equal(cell.cell, "d");
});

test("compose box grows then caps", () => {
  assert.equal(composeInnerHeight(1), 1);
  assert.equal(composeInnerHeight(3), 3);
  assert.equal(composeInnerHeight(7), 5);
});

test("visible window keeps the caret line in view", () => {
  const lines = ["a", "b", "c", "d", "e", "f", "g"];
  assert.deepEqual(visibleComposeWindow(lines, 6, 5), {
    lines: ["c", "d", "e", "f", "g"],
    line: 4,
  });
});

test("Shift+Enter, LF without return, and Ctrl+J insert a newline; Enter / CR send", () => {
  const draft = { text: "hi", caret: 2 };
  const shifted = handleComposeKey({ return: true, shift: true }, draft, 40);
  assert.equal(shifted.type, "set");
  if (shifted.type === "set") {
    assert.equal(shifted.draft.text, "hi\n");
    assert.equal(shifted.draft.caret, 3);
  }
  const lf = handleComposeKey({ return: false }, draft, 40, "\n");
  assert.equal(lf.type, "set");
  if (lf.type === "set") {
    assert.equal(lf.draft.text, "hi\n");
    assert.equal(lf.draft.caret, 3);
  }
  const ctrlJ = handleComposeKey({ ctrl: true }, draft, 40, "j");
  assert.equal(ctrlJ.type, "set");
  if (ctrlJ.type === "set") {
    assert.equal(ctrlJ.draft.text, "hi\n");
    assert.equal(ctrlJ.draft.caret, 3);
  }
  const kittyCtrlJ = handleComposeKey({}, draft, 40, "[106;5u");
  assert.equal(kittyCtrlJ.type, "set");
  if (kittyCtrlJ.type === "set") {
    assert.equal(kittyCtrlJ.draft.text, "hi\n");
  }
  const enter = handleComposeKey({ return: true, shift: false }, draft, 40);
  assert.equal(enter.type, "send");
  const cr = handleComposeKey({}, draft, 40, "\r");
  assert.equal(cr.type, "send");
  const enterLf = handleComposeKey({ return: true }, draft, 40, "\n");
  assert.equal(enterLf.type, "send");
});

test("Cmd+Delete and Cmd+Backspace clear the compose box; Option+Backspace deletes a word", () => {
  const draft = { text: "hello", caret: 3 };
  const back = handleComposeKey({ super: true, backspace: true }, draft, 40);
  assert.deepEqual(back, { type: "set", draft: { text: "", caret: 0 } });
  const del = handleComposeKey({ super: true, delete: true }, draft, 40);
  assert.deepEqual(del, { type: "set", draft: { text: "", caret: 0 } });
  const optDel = handleComposeKey({ meta: true, delete: true }, draft, 40);
  assert.notEqual(optDel.type === "set" && optDel.draft.text === "", true);
  assert.equal(optDel.type, "set");
  if (optDel.type === "set") {
    assert.equal(optDel.draft.text, "helo");
    assert.equal(optDel.draft.caret, 3);
  }
  // Alt/Option+Backspace deletes the previous word.
  const optBack = handleComposeKey({ meta: true, backspace: true }, draft, 40);
  assert.equal(optBack.type, "set");
  if (optBack.type === "set") {
    assert.equal(optBack.draft.text, "lo");
    assert.equal(optBack.draft.caret, 0);
  }
});

test("Cmd+Left and Cmd+Right jump to the current visual line ends", () => {
  const text = "hello world";
  const caret = 8;
  const laid = layoutCompose(text, caret, 8);
  assert.deepEqual(laid.lines, ["hello", "world"]);
  assert.equal(laid.line, 1);
  const left = handleComposeKey({ super: true, leftArrow: true }, { text, caret }, 8);
  assert.equal(left.type, "set");
  if (left.type === "set") {
    assert.equal(left.draft.caret, lineStartCaret(laid));
    assert.equal(left.draft.caret, 6);
  }
  const right = handleComposeKey({ super: true, rightArrow: true }, { text, caret }, 8);
  assert.equal(right.type, "set");
  if (right.type === "set") {
    assert.equal(right.draft.caret, lineEndCaret(laid, text.length));
    assert.equal(right.draft.caret, 11);
  }
  assert.equal(left.type === "set" && left.draft.caret === 0, false, "must not jump to the whole draft");
});

test("Up/Down move between compose lines when the draft is multiline", () => {
  const text = "hello world";
  const up = moveCaretVertical(text, 8, 8, -1);
  assert.equal(up, 2);
  const down = moveCaretVertical(text, 2, 8, 1);
  assert.equal(down, 8);
  const top = handleComposeKey({ upArrow: true }, { text, caret: 2 }, 8);
  assert.equal(top.type, "set");
  if (top.type === "set") assert.equal(top.draft.caret, 2);
  const single = handleComposeKey({ upArrow: true }, { text: "hi", caret: 1 }, 40);
  assert.deepEqual(single, { type: "scrollTranscript", dir: "up" });
});

test("CSI-u, modifyOtherKeys, and Esc+CR Shift+Enter insert a newline", () => {
  const draft = { text: "hi", caret: 2 };
  for (const seq of ["\x1b[13;2u", "[13;2u", "\x1b[13;2:1u", "\x1b[27;2;13~", "[27;2;13~", "\x1b\r"]) {
    const cmd = handleComposeKey({}, draft, 40, seq);
    assert.equal(cmd.type, "set", JSON.stringify(seq));
    if (cmd.type === "set") assert.equal(cmd.draft.text, "hi\n", JSON.stringify(seq));
  }
  assert.equal(handleComposeKey({ return: true, meta: true }, draft, 40, "\x1b\r").type, "set");
  const altEnter = handleComposeKey({ return: true, meta: true }, draft, 40, "");
  assert.equal(altEnter.type, "set");
  if (altEnter.type === "set") assert.equal(altEnter.draft.text, "hi\n");
  assert.equal(handleComposeKey({ return: true }, draft, 40, "\r").type, "send");
});

test("Ctrl/Alt+Left/Right and Esc+b / Esc+f move by word", () => {
  const text = "hello brave world";
  const left = handleComposeKey({ ctrl: true, leftArrow: true }, { text, caret: 14 }, 60);
  assert.equal(left.type === "set" && left.draft.caret, 12);
  const left2 = handleComposeKey({ meta: true, leftArrow: true }, { text, caret: 12 }, 60);
  assert.equal(left2.type === "set" && left2.draft.caret, 6);
  const right = handleComposeKey({ ctrl: true, rightArrow: true }, { text, caret: 0 }, 60);
  assert.equal(right.type === "set" && right.draft.caret, 6);
  const altRight = handleComposeKey({ meta: true, rightArrow: true }, { text, caret: 6 }, 60);
  assert.equal(altRight.type === "set" && altRight.draft.caret, 12);
  const escB = handleComposeKey({ meta: true }, { text, caret: text.length }, 60, "b");
  assert.equal(escB.type === "set" && escB.draft.caret, 12);
  const escF = handleComposeKey({ meta: true }, { text, caret: 0 }, 60, "f");
  assert.equal(escF.type === "set" && escF.draft.caret, 6);
  assert.equal(wordLeftCaret("one two   ", 10), 4);
  assert.equal(wordRightCaret("one two", 3), 4);
});

test("Ctrl+W, Ctrl/Alt+Backspace delete the previous word; Ctrl+Delete deletes the next word", () => {
  const draft = { text: "hello brave world", caret: 12 };
  for (const [key, input] of [
    [{ ctrl: true }, "w"],
    [{ ctrl: true }, "\x17"],
    [{ ctrl: true, backspace: true }, ""],
    [{ backspace: true }, "\b"],
    [{ ctrl: true, backspace: true }, "\x1b[127;5u"],
    [{ meta: true, backspace: true }, "\x1b\x7f"],
  ] as const) {
    const cmd = handleComposeKey(key, draft, 60, input);
    assert.equal(cmd.type, "set", JSON.stringify(input));
    if (cmd.type === "set") {
      assert.equal(cmd.draft.text, "hello world", JSON.stringify(input));
      assert.equal(cmd.draft.caret, 6, JSON.stringify(input));
    }
  }
  const del = handleComposeKey({ ctrl: true, delete: true }, { text: "hello brave world", caret: 5 }, 60);
  assert.equal(del.type === "set" && del.draft.text, "hello world");
  assert.equal(del.type === "set" && del.draft.caret, 5);
});

test("Home/End move to the current visual line edges", () => {
  const text = "hello world";
  const home = handleComposeKey({ home: true }, { text, caret: 8 }, 8);
  assert.equal(home.type === "set" && home.draft.caret, 6);
  const end = handleComposeKey({ end: true }, { text, caret: 8 }, 8);
  assert.equal(end.type === "set" && end.draft.caret, 11);
  const homeSeq = handleComposeKey({}, { text, caret: 3 }, 40, "\x1b[1~");
  assert.equal(homeSeq.type === "set" && homeSeq.draft.caret, 0);
  const endSeq = handleComposeKey({}, { text, caret: 3 }, 40, "\x1b[F");
  assert.equal(endSeq.type === "set" && endSeq.draft.caret, 11);
});

test("consecutive Shift+Enter keeps one visual row per blank draft line", () => {
  const twice = layoutCompose("a\n\n", 3, 40);
  assert.deepEqual(twice.lines, ["a", "", ""]);
  assert.equal(twice.line, 2);
  assert.equal(twice.col, 0);
  assert.equal(composeInnerHeight(twice.lines.length), 3);

  const blanks = layoutCompose("\n\n\n", 3, 40);
  assert.deepEqual(blanks.lines, ["", "", "", ""]);
  assert.equal(blanks.line, 3);
  assert.equal(composeInnerHeight(blanks.lines.length), 4);

  // Blank lines that do not hold the caret must still paint a cell, or Ink gives them height 0.
  assert.equal(composeDisplayLine(""), " ");
  assert.equal(composeDisplayLine("hola"), "hola");
  assert.deepEqual(splitLineAtCaret("", 0), { before: "", cell: " ", after: "" });
});
