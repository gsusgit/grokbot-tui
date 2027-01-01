import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { beforeEach, test } from "node:test";
import React from "react";
import { render } from "ink";
import { MockHostClient, ADA_ID } from "../src/client/mock.ts";
import type { Agent } from "../src/client/types.ts";
import { Chat, clearChatDrafts } from "../src/tui/Chat.tsx";
import {
  foldText,
  matchesBotQuery,
  moveSwitcherSelection,
  switcherEntries,
  switcherListRows,
  switcherWidth,
  switcherWindowStart,
} from "../src/tui/botSwitcher.ts";
import { parseChatCommand } from "../src/tui/commands.ts";

beforeEach(() => clearChatDrafts());

const bot = (id: string, extra: Partial<Agent> = {}): Agent => ({ id, name: id, isGroup: false, ...extra });

test("matchesBotQuery is case- and accent-insensitive substring, all words required", () => {
  assert.equal(foldText("Diseño ÁÉ"), "diseno ae");
  assert.ok(matchesBotQuery("Diseño", "diseno"));
  assert.ok(matchesBotQuery("Chief of Staff", "chief"));
  assert.ok(matchesBotQuery("Chief of Staff", "STAFF chief"));
  assert.ok(!matchesBotQuery("Chief of Staff", "chief xyz"));
  assert.ok(matchesBotQuery("Ada", ""));
  assert.ok(!matchesBotQuery("Ada", "bea"));
});

test("switcherEntries keeps lobby order and adds matching hidden bots at the end", () => {
  const agents = [
    bot("Ada"),
    bot("Bea"),
    bot("Old Bea", { isHiddenFromSidebar: true }),
    bot("Old Dev", { isHiddenFromSidebar: true }),
    bot("project X", { isGroup: true }),
  ];
  assert.deepEqual(
    switcherEntries(agents, [], "").map((e) => e.agent.name),
    ["Ada", "Bea", "project X"],
  );
  assert.deepEqual(
    switcherEntries(agents, [], "bea").map((e) => [e.agent.name, e.hidden]),
    [
      ["Bea", false],
      ["Old Bea", true],
    ],
  );
  assert.deepEqual(switcherEntries(agents, [], "zzz"), []);
});

test("moveSwitcherSelection wraps; window keeps the selection visible", () => {
  assert.equal(moveSwitcherSelection(0, 3, -1), 2);
  assert.equal(moveSwitcherSelection(2, 3, 1), 0);
  assert.equal(moveSwitcherSelection(0, 0, 1), 0);
  assert.equal(switcherWindowStart(10, 0, 4), 0);
  assert.equal(switcherWindowStart(10, 5, 4), 2);
  assert.equal(switcherWindowStart(10, 9, 4, 2), 6);
  assert.equal(switcherWindowStart(3, 2, 4), 0);
});

test("switcher size: width caps at 50 and pane-4, list fits the transcript rows", () => {
  assert.equal(switcherWidth(120), 50);
  assert.equal(switcherWidth(44), 40);
  assert.equal(switcherListRows(20, 5), 5);
  assert.equal(switcherListRows(6, 10), 3);
  assert.equal(switcherListRows(2, 10), 1);
});

test("/bots and /switch open the switcher", () => {
  assert.deepEqual(parseChatCommand("/bots", []), { type: "bots" });
  assert.deepEqual(parseChatCommand("/switch", []), { type: "bots" });
  assert.equal(parseChatCommand("/bots now", []), null);
});

function fakeStreams(columns = 80, rows = 26) {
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

function mount(columns = 80) {
  const streams = fakeStreams(columns);
  const turns = [{ id: "t1", role: "assistant", speaker: "Ada", text: "hello from Ada", timestampMs: Date.now() }];
  const client = new MockHostClient({ transcripts: { [ADA_ID]: turns as never } });
  const agent = { id: ADA_ID, name: "Ada", isGroup: false } as Agent;
  const picked: string[] = [];
  let lobby = 0;
  const instance = render(
    React.createElement(Chat, {
      client,
      agent,
      roster: [agent],
      onSwitch: () => {
        lobby += 1;
      },
      onSelectBot: (a: Agent) => picked.push(a.name),
    } as never),
    { stdout: streams.stdout, stdin: streams.stdin, debug: true, patchConsole: false, exitOnCtrlC: false },
  );
  const last = () => stripAnsi([...streams.frames].reverse().find((f) => stripAnsi(f).trim().length > 0) ?? "");
  return { ...streams, instance, last, picked, lobby: () => lobby };
}

test("Ctrl+O opens the switcher, typing filters, Enter opens the selected bot", async () => {
  const chat = mount();
  try {
    await sleep(350);
    assert.ok(!chat.last().includes("Switch bot"));
    chat.send("\x0f"); // Ctrl+O
    await sleep(120);
    let screen = chat.last();
    assert.ok(screen.includes("Switch bot"), screen);
    assert.ok(screen.includes("Ada") && screen.includes("current"));
    assert.ok(screen.includes("Chief of Staff"));

    chat.send("chief");
    await sleep(120);
    screen = chat.last();
    assert.ok(screen.includes("Chief of Staff"));
    assert.ok(!screen.includes("project X"), "filter hides non-matching bots");

    chat.send("\x7f"); // Backspace edits the filter
    await sleep(80);
    assert.ok(chat.last().includes("chie"));

    chat.send("\r");
    await sleep(120);
    assert.deepEqual(chat.picked, ["Chief of Staff"]);
    assert.ok(!chat.last().includes("Switch bot"), "closes after selecting");
    assert.equal(chat.lobby(), 0);
  } finally {
    chat.instance.unmount();
  }
});

test("Ctrl+O hint appears only in the attention line, after the switch hint", async () => {
  for (const columns of [80, 140]) {
    const chat = mount(columns);
    try {
      await sleep(200);
      const screen = chat.last();
      const lines = screen.split("\n");
      assert.equal(screen.split("Ctrl+O bots").length - 1, 1, screen);
      assert.ok(lines.some((line) => /Ctrl\+Shift\+←\/→ switch( bots)? · Ctrl\+O bots/.test(line)), screen);
      const footer = lines.find((line) => line.includes("Esc lobby"));
      assert.ok(footer, screen);
      assert.ok(!footer.includes("Ctrl+O"), footer);
    } finally {
      chat.instance.unmount();
    }
  }
});

test("arrows move the selection, keys do not reach the prompt, Esc closes without going to the lobby", async () => {
  const chat = mount();
  try {
    await sleep(350);
    chat.send("/bots"); await sleep(60); chat.send("\r");
    await sleep(150);
    assert.ok(chat.last().includes("Switch bot"), "slash command opens the switcher");
    chat.send("\x1b[B"); // Down: Ada -> Bea
    await sleep(80);
    chat.send("zz");
    await sleep(80);
    chat.send("\x7f\x7f");
    await sleep(80);
    chat.send("\x1b"); // Esc closes the popup only
    await sleep(120);
    const screen = chat.last();
    assert.ok(!screen.includes("Switch bot"));
    assert.equal(chat.lobby(), 0, "Esc inside the popup does not open the lobby");
    assert.ok(!screen.includes("zz"), "typed filter text never reaches the prompt");
    assert.deepEqual(chat.picked, []);

    chat.send("\x0f");
    await sleep(120);
    chat.send("\x1b[B");
    await sleep(80);
    chat.send("\r");
    await sleep(120);
    assert.deepEqual(chat.picked, ["Bea"]);

    chat.send("\x0f");
    await sleep(120);
    assert.ok(chat.last().includes("Switch bot"));
    chat.send("\x0f"); // shortcut again closes
    await sleep(120);
    assert.ok(!chat.last().includes("Switch bot"));
  } finally {
    chat.instance.unmount();
  }
});
