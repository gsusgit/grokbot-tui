import assert from "node:assert/strict";
import { test } from "node:test";
import type { Agent, SidebarSection } from "../src/client/types.js";
import {
  attentionItems,
  attentionSegments,
  botCycleDirection,
  botJumpNumber,
  cycleBot,
  jumpBot,
  switchableBots,
} from "../src/tui/botSwitch.js";
import { capitalizeLabel } from "../src/tui/presence.js";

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

test("jumpBot picks the Nth bot in lobby order", () => {
  const list = [bot("a"), bot("b"), bot("c")];
  assert.equal(jumpBot(list, "a", 2)?.id, "b");
  assert.equal(jumpBot(list, "b", 2), undefined);
  assert.equal(jumpBot(list, "a", 9), undefined);
});

test("Alt+Left / Alt+Right are detected in legacy and kitty encodings", () => {
  assert.equal(botCycleDirection("\x1b[1;3D", { meta: true, leftArrow: true }), -1);
  assert.equal(botCycleDirection("\x1b[1;3C", { meta: true, rightArrow: true }), 1);
  assert.equal(botCycleDirection("[1;3D", { meta: true, leftArrow: true }), -1);
  assert.equal(botCycleDirection("\x1b[1;3:1C", {}), 1);
  assert.equal(botCycleDirection("\x1b\x1b[D", {}), -1);
  assert.equal(botCycleDirection("\x1b[D", { leftArrow: true }), null);
  assert.equal(botCycleDirection("\x1b[1;5D", { ctrl: true, leftArrow: true }), null);
});

test("Alt+1..9 are detected; plain digits are not", () => {
  assert.equal(botJumpNumber("\x1b1", { meta: true }), 1);
  assert.equal(botJumpNumber("\x1b9", { meta: true }), 9);
  assert.equal(botJumpNumber("3", { meta: true }), 3);
  assert.equal(botJumpNumber("[50;3u", {}), 2);
  assert.equal(botJumpNumber("\x1b[57;3u", {}), 9);
  assert.equal(botJumpNumber("3", {}), null);
  assert.equal(botJumpNumber("\x1b0", { meta: true }), null);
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
  assert.equal(plain(attentionSegments([], 80)), "Alt+←/→ switch bots");
  const items = attentionItems(
    [bot("Carmela", { awaitingUser: true }), bot("Traktor", { unreadCount: 2 }), bot("me")],
    [],
    "me",
  );
  const segs = attentionSegments(items, 80);
  assert.equal(plain(segs), "● Carmela needs you · ● Traktor 2 new · Alt+←/→ switch");
  assert.deepEqual(
    segs.filter((s) => s.tone !== "dim").map((s) => s.tone),
    ["needs", "unread"],
  );
  const narrow = plain(attentionSegments(items, 30));
  assert.ok(narrow.length <= 30, narrow);
  assert.match(narrow, /\+1$/);
});
