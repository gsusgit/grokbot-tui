import assert from "node:assert/strict";
import { test } from "node:test";
import type { Agent, SidebarSection } from "../src/client/types.js";
import {
  activeBots,
  attentionItems,
  attentionSegments,
  botCycleDirection,
  cycleBot,
  switchableBots,
} from "../src/tui/botSwitch.js";
import { capitalizeLabel } from "../src/tui/presence.js";
import { displayWidth } from "../src/tui/lobby.js";

const bot = (id: string, extra: Partial<Agent> = {}): Agent => ({ id, name: id, isGroup: false, ...extra });

test("capitalizeLabel uppercases the first letter, skipping leading non-letters", () => {
  assert.equal(capitalizeLabel("thinking…"), "Thinking…");
  assert.equal(capitalizeLabel("mejorando el auto-tagger"), "Mejorando el auto-tagger");
  assert.equal(capitalizeLabel("Working…"), "Working…");
  assert.equal(capitalizeLabel("\"quoted\" phrase"), "\"Quoted\" phrase");
  assert.equal(capitalizeLabel("3 files · revisando"), "3 Files · revisando");
  assert.equal(capitalizeLabel("ñandú"), "Ñandú");
  assert.equal(capitalizeLabel("…"), "…");
  assert.equal(capitalizeLabel(""), "");
});

const sections: SidebarSection[] = [
  { id: "work", name: "Work", agentIds: ["traktor", "carmela"] },
  { id: "__agents__", name: "Agents", agentIds: ["groki"] },
] as SidebarSection[];

test("switchableBots follows the lobby order and leaves out Hidden Bots", () => {
  const agents = [
    bot("groki"),
    bot("carmela"),
    bot("hidden", { isHiddenFromSidebar: true }),
    bot("traktor"),
    bot("room", { isGroup: true }),
  ];
  assert.deepEqual(
    switchableBots(agents, sections).map((a) => a.id),
    ["traktor", "carmela", "groki", "room"],
  );
});

test("cycleBot walks lobby order and wraps; hidden current starts at the ends", () => {
  const list = [bot("a"), bot("b"), bot("c")];
  assert.equal(cycleBot(list, "a", 1)?.id, "b");
  assert.equal(cycleBot(list, "c", 1)?.id, "a");
  assert.equal(cycleBot(list, "a", -1)?.id, "c");
  assert.equal(cycleBot(list, "hidden", 1)?.id, "a");
  assert.equal(cycleBot(list, "hidden", -1)?.id, "c");
  assert.equal(cycleBot([bot("a")], "a", 1), undefined);
  assert.equal(cycleBot([], "a", 1), undefined);
});

test("Ctrl+Shift+Left / Ctrl+Shift+Right are detected; Ctrl, plain and Alt arrows are not", () => {
  assert.equal(botCycleDirection("\x1b[1;6D", { ctrl: true, shift: true, leftArrow: true }), -1);
  assert.equal(botCycleDirection("\x1b[1;6C", { ctrl: true, shift: true, rightArrow: true }), 1);
  assert.equal(botCycleDirection("[1;6D", {}), -1);
  assert.equal(botCycleDirection("\x1b[1;6:1C", {}), 1);
  assert.equal(botCycleDirection("\x1b[1;5D", { ctrl: true, leftArrow: true }), null);
  assert.equal(botCycleDirection("\x1b[D", { leftArrow: true }), null);
  assert.equal(botCycleDirection("\x1b[1;3D", { meta: true, leftArrow: true }), null);
});

test("attentionItems lists other bots that need you or have unread, in lobby order", () => {
  const agents = [
    bot("groki", { unreadCount: 4 }),
    bot("carmela", { awaitingUser: true, unreadCount: 2 }),
    bot("traktor", { unreadCount: 2 }),
    bot("quiet"),
    bot("hidden", { isHiddenFromSidebar: true, unreadCount: 1 }),
  ];
  const items = attentionItems(agents, sections, "groki");
  assert.deepEqual(
    items.map((i) => [i.text, i.tone]),
    [
      ["traktor 2 new", "unread"],
      ["carmela needs you", "needs"],
    ],
  );
});

test("attentionSegments: quiet hint when nothing waits, colored items plus switch hint", () => {
  const plain = (segs: { text: string }[]) => segs.map((s) => s.text).join("");
  assert.equal(plain(attentionSegments([], 80)), "Ctrl+Shift+←/→ switch bots · Ctrl+O bots");
  assert.ok(attentionSegments([], 80).every((s) => s.tone === "dim"));
  const items = attentionItems(
    [bot("Carmela", { awaitingUser: true }), bot("Traktor", { unreadCount: 2 }), bot("me")],
    [],
    "me",
  );
  const segs = attentionSegments(items, 80);
  assert.equal(plain(segs), "● Carmela needs you · ● Traktor 2 new · Ctrl+Shift+←/→ switch · Ctrl+O bots");
  assert.deepEqual(segs[segs.length - 1], { text: " · Ctrl+O bots", tone: "dim" });
  assert.deepEqual(
    segs.filter((s) => s.tone !== "dim").map((s) => s.tone),
    ["needs", "unread"],
  );
  const narrow = plain(attentionSegments(items, 30));
  assert.ok(narrow.length <= 30, narrow);
  assert.match(narrow, /\+1$/);
});

test("attentionSegments drops the Ctrl+O hint first on narrow widths", () => {
  const plain = (segs: { text: string }[]) => segs.map((s) => s.text).join("");
  assert.equal(plain(attentionSegments([], 40)), "Ctrl+Shift+←/→ switch bots · Ctrl+O bots");
  assert.equal(plain(attentionSegments([], 39)), "Ctrl+Shift+←/→ switch bots");
  assert.equal(plain(attentionSegments([], 26)), "Ctrl+Shift+←/→ switch bots");
  assert.equal(plain(attentionSegments([], 25)), "Ctrl+Shift+←/→ switch bo…");

  const items = attentionItems(
    [bot("Carmela", { awaitingUser: true }), bot("Traktor", { unreadCount: 2 }), bot("me")],
    [],
    "me",
  );
  const full = "● Carmela needs you · ● Traktor 2 new · Ctrl+Shift+←/→ switch";
  assert.equal(plain(attentionSegments(items, 75)), full + " · Ctrl+O bots");
  assert.equal(plain(attentionSegments(items, 74)), full);
  assert.equal(plain(attentionSegments(items, 61)), full);
  for (const w of [59, 30]) {
    const text = plain(attentionSegments(items, w));
    assert.ok(!text.includes("Ctrl+"), text);
  }
  assert.equal(plain(attentionSegments(items, 60)), "● Carmela needs you · +1 · Ctrl+Shift+←/→ switch");

  const long = attentionItems([bot("日本語のとても長いボットの名前です、これは表示しきれません", { awaitingUser: true }), bot("me")], [], "me");
  for (const list of [[], items, long]) {
    for (let w = 1; w <= 140; w++) {
      const text = plain(attentionSegments(list, w));
      if (w >= 30 || text.includes("Ctrl+O bots")) assert.ok(displayWidth(text) <= w, text);
      if (text.includes("Ctrl+O bots")) {
        assert.ok(text.endsWith(" · Ctrl+O bots"), text);
        assert.ok(text.includes("Ctrl+Shift+←/→ switch"), text);
      }
    }
  }
});

test("activeBots keeps the open chat, visited bots and bots with a status, in order", () => {
  const list = [
    bot("idle"),
    bot("needs", { awaitingUser: true }),
    bot("current"),
    bot("unread", { unreadCount: 2 }),
    bot("visited"),
    bot("idle2"),
  ];
  assert.deepEqual(
    activeBots(list, "current", new Set(["visited"])).map((a) => a.id),
    ["needs", "current", "unread", "visited"],
  );
});
