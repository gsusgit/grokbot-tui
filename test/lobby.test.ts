import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import React from "react";
import { render } from "ink";
import type { Agent, SidebarSection } from "../src/client/types.js";
import { Picker } from "../src/tui/Picker.js";
import {
  EMBLEM,
  displayWidth,
  fitText,
  frameBottom,
  frameTop,
  lobbyMetrics,
  lobbySummary,
  rowStatus,
  scrollLabel,
  sectionRule,
  summaryText,
} from "../src/tui/lobby.js";
import { pickerItems, pickerRows, visiblePickerRows } from "../src/tui/roster.js";

const bot = (id: string, extra: Partial<Agent> = {}): Agent => ({ id, name: id, isGroup: false, ...extra });
const agents: Agent[] = [
  bot("Carmela", { unreadCount: 2 }),
  bot("Victoria"),
  bot("Gsus"),
  bot("Omarchy", { isRunning: true }),
  bot("Padel", { awaitingUser: true }),
  bot("Groki", { isHiddenFromSidebar: true }),
  { id: "ch", name: "project X", isGroup: true },
];
const sections: SidebarSection[] = [
  { id: "c", name: "Carmela", agentIds: ["Carmela", "Victoria"] },
  { id: "g", name: "Gsus", agentIds: ["Gsus", "Omarchy", "Padel"] },
];

test("lobby metrics: header + container + footer fill the terminal exactly", () => {
  for (const [columns, rows] of [[90, 30], [60, 20], [40, 12], [80, 24], [200, 60], [56, 19], [55, 40]] as const) {
    const m = lobbyMetrics(columns, rows);
    assert.equal(m.headerHeight + m.listHeight + m.footerHeight, m.height, `${columns}x${rows}`);
    assert.equal(m.innerList, m.listHeight - 2);
    assert.ok(m.innerList >= 1);
    assert.equal(m.inner, m.width - 4);
  }
  assert.equal(lobbyMetrics(90, 30).compact, false);
  assert.equal(lobbyMetrics(90, 30).headerHeight, EMBLEM.length + 2);
  assert.equal(lobbyMetrics(60, 20).compact, false);
  assert.equal(lobbyMetrics(40, 12).compact, true);
  assert.equal(lobbyMetrics(70, 18).compact, true);
  assert.equal(lobbyMetrics(50, 30).compact, true);
  assert.equal(lobbyMetrics(40, 12).innerList, 12 - 3 - 1 - 2);
  assert.equal(lobbyMetrics(90, 30).innerList, 30 - 6 - 1 - 2);
});

test("emblem lines share one width and use widely supported glyphs", () => {
  assert.equal(EMBLEM.length, 4);
  for (const line of EMBLEM) assert.equal(displayWidth(line), 10);
  assert.ok(EMBLEM.join("").split("").every((c) => " ▄▀█▌▐▘▞".includes(c)));
});

test("frame helpers always produce exactly the requested width", () => {
  for (const width of [40, 56, 60, 90, 120]) {
    for (const right of ["", "1/14", "↑ 14/14", "↑ 3/14 ↓"]) {
      assert.equal(displayWidth(frameTop(width, "Pick a bot", right)), width);
      assert.ok(frameTop(width, "Pick a bot", right).startsWith("╭─ Pick a bot "));
    }
    assert.equal(displayWidth(frameBottom(width)), width);
    assert.equal(displayWidth(sectionRule("Carmela", 5, width - 4)), width - 4);
  }
  assert.ok(frameTop(60, "Pick a bot", "3/12 ↓").endsWith(" 3/12 ↓ ─╮"));
  assert.equal(sectionRule("Carmela", 5, 30), "── Carmela · 5 " + "─".repeat(15));
});

test("fitText truncates by terminal cells", () => {
  assert.equal(fitText("abcdef", 10), "abcdef");
  assert.equal(fitText("abcdef", 4), "abc…");
  assert.equal(displayWidth(fitText("日本語のボット名前", 7)), 7);
});

test("lobby summary and row status", () => {
  const summary = lobbySummary(agents);
  assert.deepEqual(summary, { bots: 6, channels: 1, working: 1, needsYou: 1, unread: 1 });
  assert.equal(summaryText(summary), "6 bots · 1 channel · 1 working · 1 needs you · 1 unread");
  assert.equal(summaryText(lobbySummary([bot("a")])), "1 bot");
  assert.equal(summaryText(summary, true).endsWith("refreshing…"), true);
  assert.deepEqual(rowStatus(bot("x", { awaitingUser: true, unreadCount: 3 })), { text: "● needs you", tone: "needs" });
  assert.deepEqual(rowStatus(bot("x", { isRunning: true, unreadCount: 3 })), { text: "working · 3 new", tone: "working" });
  assert.deepEqual(rowStatus(bot("x", { unreadCount: 1 })), { text: "1 new", tone: "unread" });
  assert.equal(rowStatus(bot("x")), null);
  assert.equal(scrollLabel(3, 12, false, true), "3/12 ↓");
  assert.equal(scrollLabel(12, 12, true, false), "↑ 12/12");
});

type Frame = { lines: string[]; raw: string };

async function renderPicker(columns: number, rows: number, list = agents, keys: string[] = []): Promise<Frame> {
  const frames: string[] = [];
  const stdout: any = new EventEmitter();
  Object.assign(stdout, { columns, rows, isTTY: true, write: (s: string) => { frames.push(s); return true; } });
  const stdin: any = new EventEmitter();
  let pending = "";
  Object.assign(stdin, {
    isTTY: true, setRawMode: () => stdin, setEncoding: () => stdin, resume: () => stdin,
    pause: () => stdin, ref: () => stdin, unref: () => stdin,
    read: () => { const p = pending; pending = ""; return p || null; },
  });
  const stderr: any = new EventEmitter();
  Object.assign(stderr, { columns, rows, isTTY: true, write: () => true });
  const instance = render(
    React.createElement(Picker, { agents: list, sections, onSelect: () => {}, onRefresh: () => {} }),
    { stdout, stdin, stderr, debug: true, patchConsole: false, exitOnCtrlC: false },
  );
  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  try {
    await sleep(80);
    for (const key of keys) {
      pending += key;
      stdin.emit("readable");
      await sleep(40);
    }
    await sleep(40);
    const raw = frames.filter((f) => f.trim()).at(-1) ?? "";
    const plain = raw.replace(/\u001b\[[0-9;?]*[A-Za-z]/g, "");
    return { lines: plain.replace(/\n$/, "").split("\n"), raw };
  } finally {
    instance.unmount();
  }
}

for (const [columns, rows] of [[90, 30], [60, 20], [40, 12], [70, 18]] as const) {
  test(`lobby frame ${columns}x${rows} fits the terminal and puts "Pick a bot" in the container`, async () => {
    const { lines } = await renderPicker(columns, rows);
    const m = lobbyMetrics(columns, rows);
    assert.equal(lines.length, m.height);
    for (const line of lines) assert.ok(displayWidth(line) <= m.width, `too wide: ${line}`);
    const pick = lines.findIndex((line) => line.includes("Pick a bot"));
    assert.equal(pick, m.headerHeight, "Pick a bot sits on the top border of the bots container");
    assert.ok(lines[pick]!.startsWith("╭─ Pick a bot "));
    assert.equal(lines.filter((line) => line.includes("Pick a bot")).length, 1);
    assert.ok(!lines.slice(0, m.headerHeight).some((line) => line.includes("Pick a bot")));
    const header = lines.slice(0, m.headerHeight).join("\n");
    assert.ok(header.includes("Grok Bot"));
    if (m.compact) {
      assert.ok(header.includes("▞▞"));
      assert.ok(!header.includes("▄██████▄"));
    } else {
      for (const line of EMBLEM) assert.ok(header.includes(line.trim()), line);
    }
    assert.ok(lines.some((line) => line.includes("── Carmela · 2 ")));
    assert.ok(lines.some((line) => line.includes("▸ ● Carmela")));
    assert.ok(lines.at(-1)!.includes("q quit"));
    // Container bottom border is right above the footer.
    assert.ok(lines[m.height - 2]!.startsWith("╰"));
  });
}

test("lobby scrolls the selected bot into view and marks hidden rows above", async () => {
  const many = Array.from({ length: 30 }, (_, i) => bot(`bot ${String(i + 1).padStart(2, "0")}`));
  const downs = Array.from({ length: 29 }, () => "\u001b[B");
  const { lines } = await renderPicker(60, 20, many, downs);
  const m = lobbyMetrics(60, 20);
  assert.equal(lines.length, m.height);
  assert.ok(lines.some((line) => line.includes("▸ ● bot 30")));
  const title = lines[m.headerHeight]!;
  assert.ok(title.includes("↑ 30/30"), title);
  const rowsAll = pickerRows(many, sections);
  const visible = visiblePickerRows(rowsAll, "bot 30", m.innerList);
  assert.ok(visible.some((row) => row.kind === "item" && row.agent.id === "bot 30"));
  assert.equal(pickerItems(many, sections).length, 30);
});

test("lobby right-aligns status badges and truncates long names", async () => {
  const long = [bot("Short", { unreadCount: 4 }), bot("A very long bot name that must be truncated on a narrow terminal")];
  const { lines } = await renderPicker(40, 12, long, ["\u001b[B"]);
  const short = lines.find((line) => line.includes("Short"))!;
  assert.ok(short.endsWith("4 new │"), short);
  const truncated = lines.find((line) => line.includes("A very long"))!;
  assert.ok(truncated.includes("…"), truncated);
  assert.equal(displayWidth(truncated), 40);
});
