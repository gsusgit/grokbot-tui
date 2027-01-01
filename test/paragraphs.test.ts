
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import React from "react";
import { render } from "ink";
import { MockHostClient, ADA_ID } from "../src/client/mock.ts";
import { Chat, clearChatDrafts } from "../src/tui/Chat.tsx";

function fakeStreams(columns = 80, rows = 30) {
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
  return { frames, stdout, stdin };
}

const stripAnsi = (s: string) => s.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "");
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test("blank lines between bot paragraphs take a visible row on screen", async () => {
  clearChatDrafts();
  const streams = fakeStreams();
  const turns = [
    { id: "1", role: "assistant", speaker: "assistant", text: "Primer párrafo.\n\nSegundo párrafo.\nTercer párrafo.", timestampMs: Date.now() },
  ];
  const client = new MockHostClient({ transcripts: { [ADA_ID]: turns as never } });
  const agent = { id: ADA_ID, name: "Ada", isGroup: false };
  const instance = render(React.createElement(Chat, { client, agent, roster: [agent], onSwitch: () => {} }), {
    stdout: streams.stdout,
    stdin: streams.stdin,
    debug: true,
    patchConsole: false,
    exitOnCtrlC: false,
  });
  try {
    await sleep(300);
    const lines = stripAnsi(streams.frames[streams.frames.length - 1] ?? "").split("\n").map((l) => l.trim());
    const a = lines.findIndex((l) => l.includes("Primer párrafo."));
    const b = lines.findIndex((l) => l.includes("Segundo párrafo."));
    const c = lines.findIndex((l) => l.includes("Tercer párrafo."));
    assert.ok(a >= 0 && b >= 0 && c >= 0, lines.join("\n"));
    assert.equal(b - a, 2, "one blank row between paragraphs separated by a blank line");
    assert.equal(lines[a + 1], "");
    assert.equal(c - b, 2, "one blank row between paragraphs separated by a single newline after a period");
    assert.equal(lines[b + 1], "");
  } finally {
    instance.unmount();
  }
});
