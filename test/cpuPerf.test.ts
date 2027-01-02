import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { beforeEach, test } from "node:test";
import React from "react";
import { render, Text } from "ink";
import type { Agent, ChatTurn, HostClient } from "../src/client/types.ts";
import { Chat, clearChatDrafts } from "../src/tui/Chat.tsx";
import { CURSOR_BLINK_IDLE_MS, useCursorBlink } from "../src/tui/cursorBlink.ts";
import { ROSTER_IDLE_POLL_MS, ROSTER_LIVE_POLL_MS, rosterPollDelayMs, WORKING_SPINNER_MS } from "../src/tui/presence.ts";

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
  const stdin: any = new EventEmitter();
  stdin.isTTY = true;
  stdin.setRawMode = () => stdin;
  stdin.setEncoding = () => stdin;
  stdin.resume = () => stdin;
  stdin.pause = () => stdin;
  stdin.ref = () => stdin;
  stdin.unref = () => stdin;
  stdin.read = () => null;
  return { stdout, stdin, frames };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("chat: working spinner ticks and unchanged polls do not recompute transcript layout", async () => {
  let textReads = 0;
  const turns: ChatTurn[] = [];
  for (let i = 0; i < 30; i++) {
    const raw = "Message #" + i + " with **bold** and normal text.\n\nSecond paragraph.";
    const turn: ChatTurn = {
      id: `m-${i}`,
      entryId: `e-${i}`,
      role: i % 2 === 0 ? "user" : "assistant",
      speaker: i % 2 === 0 ? "you" : "Groki",
      text: raw,
      timestampMs: Date.now() - (30 - i) * 1000,
    };
    Object.defineProperty(turn, "text", {
      enumerable: true,
      get() {
        textReads++;
        return raw;
      },
    });
    turns.push(turn);
  }

  const agent: Agent = {
    id: "work-bot",
    name: "Groki",
    status: "running",
    isRunning: true,
    currentActivity: { kind: "thinking" },
    isGroup: false,
  } as unknown as Agent;

  const client = {
    source: "test-cpu",
    rosterCacheKey: "mock",
    listAgents: async () => [{ ...agent }],
    getTranscript: async () => turns,
    sendPrompt: async () => ({ ok: true }),
  } as unknown as HostClient;

  const { stdout, stdin } = fakeStreams(100, 30);
  let renders = 0;
  const inst = render(
    React.createElement(Chat, { client, agent, roster: [agent], pollMs: 500, onSwitch: () => {} }),
    {
      stdout,
      stdin,
      exitOnCtrlC: false,
      patchConsole: false,
      incrementalRendering: true,
      onRender: () => {
        renders++;
      },
    },
  );
  try {
    await sleep(120);
    const readsAfterLoad = textReads;
    const rendersAfterLoad = renders;

    // Wait through several spinner ticks (WORKING_SPINNER_MS = 150ms) and transcript polls (250ms).
    await sleep(WORKING_SPINNER_MS * 4 + 100);

    assert.ok(renders > rendersAfterLoad, "expected spinner ticks to render");
    // Unchanged polls only inspect turns via mergePolledTranscript; Chat must not re-render transcript layout.
    // Specifically, turnsToRows reads every turn.text multiple times; if it re-ran on each spinner tick,
    // reads would jump by hundreds.
    const deltaReads = textReads - readsAfterLoad;
    assert.ok(
      deltaReads < turns.length * 4,
      `expected spinner ticks not to re-run transcript layout (extra text reads: ${deltaReads})`,
    );
  } finally {
    inst.unmount();
  }
});

test("useCursorBlink pauses blinking after idleMs and stays solid visible", async () => {
  assert.ok(CURSOR_BLINK_IDLE_MS >= 5_000, "idle timeout should be at least 5 seconds");
  let states: boolean[] = [];
  function Probe({ idleMs }: { idleMs: number }) {
    const on = useCursorBlink(true, "", 0, idleMs);
    states.push(on);
    return React.createElement(Text, null, on ? "ON" : "OFF");
  }
  const { stdout, stdin } = fakeStreams(40, 5);
  const inst = render(React.createElement(Probe, { idleMs: 120 }), {
    stdout,
    stdin,
    exitOnCtrlC: false,
    patchConsole: false,
  });
  try {
    await sleep(200);
    const countAfterIdle = states.length;
    assert.equal(states.at(-1), true, "cursor should settle to solid ON after idle timeout");
    await sleep(700);
    assert.equal(states.length, countAfterIdle, "no further blink ticks after idle timeout");
  } finally {
    inst.unmount();
  }
});

test("rosterPollDelayMs backs off when idle and stays fast when any bot is running or chat is busy", () => {
  const idleRoster = [
    { id: "a", name: "A", status: "idle", isRunning: false } as unknown as Agent,
    { id: "b", name: "B", status: "idle", isRunning: false } as unknown as Agent,
  ];
  const busyRoster = [
    { id: "a", name: "A", status: "idle", isRunning: false } as unknown as Agent,
    { id: "b", name: "B", status: "running", isRunning: true } as unknown as Agent,
  ];
  assert.equal(rosterPollDelayMs(idleRoster, false), ROSTER_IDLE_POLL_MS);
  assert.equal(rosterPollDelayMs(idleRoster, true), ROSTER_LIVE_POLL_MS);
  assert.equal(rosterPollDelayMs(busyRoster, false), ROSTER_LIVE_POLL_MS);
  assert.ok(ROSTER_IDLE_POLL_MS > ROSTER_LIVE_POLL_MS);
});

