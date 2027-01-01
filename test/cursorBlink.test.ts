import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { beforeEach, test } from "node:test";
import React from "react";
import chalk from "chalk";
import { render } from "ink";
import { MockHostClient, ADA_ID } from "../src/client/mock.ts";
import { Chat, clearChatDrafts } from "../src/tui/Chat.tsx";
import { CURSOR_BLINK_MS, cursorCellStyle } from "../src/tui/cursorBlink.ts";
import { loadUserBlockTheme } from "../src/tui/theme.ts";

beforeEach(() => clearChatDrafts());

// The shell may run tests with NO_COLOR=1; force colours so inverse/background codes are emitted.
chalk.level = 3;

// The prompt color follows the active Omarchy theme.
const promptBackground = loadUserBlockTheme().promptBackground;
const PROMPT_BG = promptBackground.startsWith("#")
  ? "48;2;" + [1, 3, 5].map((i) => parseInt(promptBackground.slice(i, i + 2), 16)).join(";") + "m"
  : "40m";

function fakeStreams(columns = 60, rows = 24) {
  const frames: string[] = [];
  const stdout: any = new EventEmitter();
  stdout.columns = columns;
  stdout.rows = rows;
  stdout.isTTY = true;
  stdout.write = (s: string) => {
    frames.push(s);
    return true;
  };
  let pending = "";
  const stdin: any = new EventEmitter();
  stdin.isTTY = true;
  stdin.setRawMode = () => stdin;
  stdin.setEncoding = () => stdin;
  stdin.resume = () => stdin;
  stdin.pause = () => stdin;
  stdin.ref = () => stdin;
  stdin.unref = () => stdin;
  stdin.read = () => {
    const p = pending;
    pending = "";
    return p || null;
  };
  const send = (data: string) => {
    pending += data;
    stdin.emit("readable");
  };
  return { frames, stdout, stdin, send };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const stripAnsi = (s: string) => s.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "");

/** Prompt block rows (padding row, text rows, padding row), raw with ANSI. */
function promptRows(frame: string): string[] {
  const lines = frame.split("\n");
  const start = lines.findIndex((l) => l.includes(PROMPT_BG));
  if (start < 0) return [];
  const out: string[] = [];
  for (let i = start; i < lines.length && lines[i]!.includes(PROMPT_BG); i++) out.push(lines[i]!);
  return out;
}

function mountChat(turns: { id: string; role: string; speaker: string; text: string }[] = []) {
  const streams = fakeStreams();
  const client = new MockHostClient({
    transcripts: {
      [ADA_ID]: turns.map((t) => ({ ...t, timestampMs: Date.now() })) as never,
    },
  });
  const agent = { id: ADA_ID, name: "Ada", isGroup: false };
  const instance = render(React.createElement(Chat, { client, agent, roster: [agent], onSwitch: () => {} }), {
    stdout: streams.stdout,
    stdin: streams.stdin,
    debug: true,
    patchConsole: false,
    exitOnCtrlC: false,
  });
  const last = () => streams.frames[streams.frames.length - 1] ?? "";
  return { ...streams, instance, last };
}

test("cursor cell style: inverse when on, plain when blink off, dim when the prompt is inactive", () => {
  assert.equal(cursorCellStyle(true, true), "inverse");
  assert.equal(cursorCellStyle(true, false), "plain");
  assert.equal(cursorCellStyle(false, true), "dim");
  assert.equal(cursorCellStyle(false, false), "dim");
  assert.equal(CURSOR_BLINK_MS, 530);
});

test("empty prompt: placeholder is English 'Type a message…', and the blink-off cursor keeps a 1-column space", async () => {
  const chat = mountChat();
  try {
    await sleep(250);
    const on = promptRows(chat.last());
    assert.ok(on.length >= 3, "prompt block rendered");
    const onText = on[1]!;
    assert.match(onText, /\x1b\[7m \x1b\[27m/, "cursor block visible on the empty prompt");
    assert.match(stripAnsi(onText), /^ {3} {2}Type a message…\s*$/, "placeholder 'Type a message…' one space after the cursor cell");
    assert.doesNotMatch(stripAnsi(chat.last()), /Escribe/);

    await sleep(CURSOR_BLINK_MS + 80);
    const off = promptRows(chat.last());
    const offText = off[1]!;
    assert.doesNotMatch(offText, /\x1b\[7m/, "cursor hidden in the off phase");
    assert.equal(stripAnsi(offText), stripAnsi(onText), "off phase keeps the same text and width");
    assert.equal(stripAnsi(offText).length, stripAnsi(onText).length);

    await sleep(CURSOR_BLINK_MS + 40);
    assert.match(promptRows(chat.last())[1]!, /\x1b\[7m \x1b\[27m/, "cursor visible again on the next phase");
  } finally {
    chat.instance.unmount();
  }
});

test("blink off over a character shows that character un-inverted, and typing resets the cursor to visible", async () => {
  const chat = mountChat();
  try {
    await sleep(250);
    chat.send("hi");
    await sleep(60);
    chat.send("\x1b[D"); // Left: cursor sits on "i"
    await sleep(60);
    const onText = promptRows(chat.last())[1]!;
    assert.match(onText, /h\x1b\[7mi\x1b\[27m/, "cursor inverted over 'i'");

    await sleep(CURSOR_BLINK_MS + 80);
    const offText = promptRows(chat.last())[1]!;
    assert.doesNotMatch(offText, /\x1b\[7m/, "off phase is not inverted");
    assert.match(stripAnsi(offText), /^ {3}hi\s*$/, "'i' stays visible");

    // Typing while hidden makes the cursor solid again right away.
    chat.send("X");
    await sleep(60);
    const afterType = promptRows(chat.last())[1]!;
    assert.match(stripAnsi(afterType), /^ {3}hXi/);
    assert.match(afterType, /\x1b\[7m/, "cursor visible right after typing");
    await sleep(CURSOR_BLINK_MS - 160);
    assert.match(promptRows(chat.last())[1]!, /\x1b\[7m/, "timer restarted: still visible before a full period");

    // Moving the cursor also resets it to visible.
    await sleep(200);
    assert.doesNotMatch(promptRows(chat.last())[1]!, /\x1b\[7m/, "hidden again after the period");
    chat.send("\x1b[D");
    await sleep(60);
    assert.match(promptRows(chat.last())[1]!, /\x1b\[7m/, "cursor visible right after moving");
  } finally {
    chat.instance.unmount();
  }
});

test("unmounting the chat clears the blink interval", async () => {
  const before = process.getActiveResourcesInfo().filter((r) => r === "Timeout").length;
  const chat = mountChat();
  await sleep(250);
  const during = process.getActiveResourcesInfo().filter((r) => r === "Timeout").length;
  assert.ok(during > before, "blink timer running while mounted");
  chat.instance.unmount();
  await sleep(100);
  const after = process.getActiveResourcesInfo().filter((r) => r === "Timeout").length;
  assert.ok(after < during, "blink timer cleared on unmount");
});

test("Up/Down move the prompt caret and do not scroll the transcript; PageUp still scrolls", async () => {
  const turns = Array.from({ length: 40 }, (_, i) => ({
    id: "t" + i,
    role: i % 2 ? "assistant" : "user",
    speaker: i % 2 ? "Ada" : "you",
    text: "turn number " + i,
  }));
  const chat = mountChat(turns);
  const firstVisibleTurn = () => stripAnsi(chat.last()).split("\n").find((l) => /turn number/.test(l))?.trim() ?? "";
  const caretRow = () => promptRows(chat.last()).map(stripAnsi).join("|");
  try {
    await sleep(300);
    const topBefore = firstVisibleTurn();
    assert.ok(topBefore.length > 0);

    chat.send("hello");
    await sleep(60);
    chat.send("\x1b[A"); // Up on a single line -> start
    await sleep(60);
    assert.match(promptRows(chat.last())[1]!, /\x1b\[7mh\x1b\[27mello/);
    assert.equal(firstVisibleTurn(), topBefore, "Up does not scroll");

    chat.send("\x1b[B"); // Down on a single line -> end
    await sleep(60);
    assert.match(promptRows(chat.last())[1]!, /hello\x1b\[7m \x1b\[27m/);
    assert.equal(firstVisibleTurn(), topBefore, "Down does not scroll");

    chat.send("\x1b\r"); // Shift+Enter newline
    await sleep(40);
    chat.send("second");
    await sleep(60);
    // The extra prompt line shrinks the transcript by one row, which can move the top line.
    const topMultiline = firstVisibleTurn();
    chat.send("\x1b[A"); // Up one line, column preserved (end of "second" = col 6 -> end of "hello")
    await sleep(60);
    let rows = promptRows(chat.last()).map(stripAnsi);
    assert.match(rows[1]!, /hello/);
    assert.match(promptRows(chat.last())[1]!, /hello\x1b\[7m \x1b\[27m/, "moved up to the first line, same column");
    chat.send("\x1b[A"); // Already on first line -> start of line
    await sleep(60);
    assert.match(promptRows(chat.last())[1]!, /\x1b\[7mh\x1b\[27mello/);
    chat.send("\x1b[B"); // Down one line
    await sleep(60);
    assert.match(promptRows(chat.last())[2]!, /\x1b\[7ms\x1b\[27mecond/);
    chat.send("\x1b[B"); // Already on last line -> end of line
    await sleep(60);
    assert.match(promptRows(chat.last())[2]!, /second\x1b\[7m \x1b\[27m/);
    assert.equal(firstVisibleTurn(), topMultiline, "multiline Up/Down do not scroll");
    void caretRow;

    chat.send("\x1b[5~"); // PageUp
    await sleep(80);
    assert.notEqual(firstVisibleTurn(), topBefore, "PageUp still scrolls the transcript");
  } finally {
    chat.instance.unmount();
  }
});
