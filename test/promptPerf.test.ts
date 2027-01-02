import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { beforeEach, test } from "node:test";
import React from "react";
import { render } from "ink";
import type { Agent, ChatTurn, HostClient } from "../src/client/types.ts";
import { Chat, clearChatDrafts } from "../src/tui/Chat.tsx";

beforeEach(() => clearChatDrafts());

function fakeStreams(columns = 100, rows = 30) {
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
  return { stdout, stdin, send, frames };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const stripAnsi = (s: string) => s.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "");

function makeMockClient(turns: ChatTurn[]): { agent: Agent; client: HostClient } {
  const agent: Agent = { id: "perf-bot", name: "Groki", status: "idle", isGroup: false } as unknown as Agent;
  const client = {
    source: "test-perf",
    rosterCacheKey: "mock",
    listAgents: async () => [agent],
    getTranscript: async () => turns,
    sendPrompt: async () => ({ ok: true }),
  } as unknown as HostClient;
  return { agent, client };
}

test("chat: batched Backspace, Delete, arrows and mixed chunks apply every keystroke", async () => {
  const { agent, client } = makeMockClient([
    { id: "t1", role: "assistant", speaker: "Groki", text: "Hola", timestampMs: Date.now() },
  ]);
  const { stdout, stdin, send, frames } = fakeStreams(100, 30);
  const inst = render(
    React.createElement(Chat, { client, agent, roster: [agent], pollMs: 500, onSwitch: () => {} }),
    { stdout, stdin, exitOnCtrlC: false, patchConsole: false },
  );
  try {
    await sleep(80);

    // Type a string, then send 5 backspaces in a single stdin chunk.
    send("abcdefghij");
    await sleep(50);
    let mark = frames.length;
    send("\x7f\x7f\x7f\x7f\x7f");
    await sleep(50);
    let out = stripAnsi(frames.slice(mark).join(""));
    assert.ok(out.includes("abcde"), "expected 5 chars left after 5x Backspace");
    assert.ok(!out.includes("abcdef"), "expected all 5 backspaces to apply, not just 1");

    // Mixed typing + repeated backspace in one chunk: abcde + xyz - 2 => abcdex
    mark = frames.length;
    send("xyz\x7f\x7f");
    await sleep(50);
    out = stripAnsi(frames.slice(mark).join(""));
    assert.ok(out.includes("abcdex"), "expected mixed chunk to insert and delete in order");
    assert.ok(!out.includes("abcdexy"), "expected 2 trailing chars deleted");

    // Move caret left 3 times in one chunk, then Delete 2 chars forward: abcdex -> abcx
    mark = frames.length;
    send("\x1b[D\x1b[D\x1b[D\x1b[3~\x1b[3~");
    await sleep(50);
    out = stripAnsi(frames.slice(mark).join(""));
    assert.ok(out.includes("abcx"), "expected 3x Left + 2x Delete to leave abcx");
    assert.ok(!out.includes("abcd"), "expected d and e deleted forward");
  } finally {
    inst.unmount();
  }
});

test("chat: typing and deleting in the prompt does not recompute transcript layout", async () => {
  let markdownTextReads = 0;
  const turns: ChatTurn[] = [];
  for (let i = 0; i < 20; i++) {
    const raw = "Message #" + i + " with **markdown** and `code`\n\nSecond paragraph.";
    const turn: ChatTurn = {
      id: `m-${i}`,
      entryId: `e-${i}`,
      role: i % 2 === 0 ? "user" : "assistant",
      speaker: i % 2 === 0 ? "you" : "Groki",
      text: raw,
      timestampMs: Date.now() - (20 - i) * 1000,
    };
    Object.defineProperty(turn, "text", {
      enumerable: true,
      get() {
        markdownTextReads += 1;
        return raw;
      },
    });
    turns.push(turn);
  }

  const { agent, client } = makeMockClient(turns);
  const { stdout, stdin, send } = fakeStreams(100, 30);
  const inst = render(
    React.createElement(Chat, { client, agent, roster: [agent], pollMs: 500, onSwitch: () => {} }),
    { stdout, stdin, exitOnCtrlC: false, patchConsole: false },
  );
  try {
    await sleep(100);
    const readsAfterLoad = markdownTextReads;
    assert.ok(readsAfterLoad > 0, "expected initial transcript layout to read turn text");

    // Type several characters and delete them one by one and in batches.
    for (const ch of "hello world") {
      send(ch);
      await sleep(10);
    }
    send("\x7f\x7f\x7f\x7f\x7f");
    await sleep(40);
    for (let i = 0; i < 6; i++) {
      send("\x7f");
      await sleep(10);
    }
    await sleep(50);

    assert.equal(
      markdownTextReads,
      readsAfterLoad,
      "prompt edits must not recompute turnsToRows over the transcript",
    );
  } finally {
    inst.unmount();
  }
});
