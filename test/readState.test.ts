import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { HttpHostClient } from "../src/client/host.js";
import { MockHostClient } from "../src/client/mock.js";
import {
  applyReadMarks,
  displayedUnread,
  loadReadMarks,
  noteRead,
  pruneReadMarks,
  readStatePath,
  saveReadMarks,
  transcriptTailId,
  type ReadMarks,
} from "../src/client/readState.js";
import { asAgentRow } from "../src/client/transcript.js";
import type { Agent, ChatTurn } from "../src/client/types.js";
import { agentBadge } from "../src/tui/roster.js";

function bot(extra: Partial<Agent> = {}): Agent {
  return { id: "traktor", name: "Traktor", isGroup: false, ...extra };
}

test("listAgents rows keep lastMessageId, newestEntryId and lastActivityAt", () => {
  const row = asAgentRow({
    id: "a",
    name: "A",
    hasUnread: true,
    unreadCount: 2,
    lastMessageId: "m7",
    newestEntryId: "e9",
    lastActivityAt: 1700,
  });
  assert.equal(row?.lastMessageId, "m7");
  assert.equal(row?.newestEntryId, "e9");
  assert.equal(row?.lastActivityAtMs, 1700);
  assert.equal(row?.unreadCount, 2);
  const bare = asAgentRow({ id: "b", name: "B", lastMessageId: null });
  assert.equal(bare?.lastMessageId, undefined);
  assert.equal(bare?.lastActivityAtMs, undefined);
});

test("reading a chat in the TUI drops its lobby badge to 0 while the host count is stale", () => {
  const before = bot({ unreadCount: 3, lastMessageId: "m1", lastActivityAtMs: 100 });
  assert.equal(agentBadge(before), "  (3 new)");
  const marks = noteRead({}, before, { tailEntryId: "t1", serverAck: false });
  const [shown] = applyReadMarks([before], marks);
  assert.equal(shown?.unreadCount, undefined);
  assert.equal(agentBadge(shown!), "");
});

test("newer messages after reading show up again", () => {
  const read = bot({ unreadCount: 3, lastMessageId: "m1" });
  // Host never accepted the read: count keeps the old 3, so show only the growth.
  const local = noteRead({}, read, { serverAck: false });
  assert.equal(displayedUnread(bot({ unreadCount: 5, lastMessageId: "m2" }), local.traktor), 2);
  // Host accepted the read and restarted counting: show the host count.
  const acked = noteRead({}, read, { serverAck: true });
  assert.equal(displayedUnread(bot({ unreadCount: 1, lastMessageId: "m2" }), acked.traktor), 1);
  assert.equal(displayedUnread(bot({ unreadCount: 2, lastMessageId: "m3" }), acked.traktor), 2);
  // Same newest message → still read.
  assert.equal(displayedUnread(bot({ unreadCount: 3, lastMessageId: "m1" }), acked.traktor), 0);
});

test("host reporting 0 clears the badge, and other bots are untouched", () => {
  const marks = noteRead({}, bot({ unreadCount: 3, lastMessageId: "m1" }), { serverAck: true });
  assert.equal(displayedUnread(bot({ lastMessageId: "m1" }), marks.traktor), 0);
  const other = bot({ id: "other", unreadCount: 4, lastMessageId: "x" });
  assert.deepEqual(applyReadMarks([other], marks), [other]);
  assert.equal(displayedUnread(other, undefined), 4);
});

test("hosts without message markers fall back to activity time, then the unread baseline", () => {
  const byTime = noteRead({}, bot({ unreadCount: 2, lastActivityAtMs: 100 }));
  assert.equal(displayedUnread(bot({ unreadCount: 2, lastActivityAtMs: 100 }), byTime.traktor), 0);
  assert.equal(displayedUnread(bot({ unreadCount: 3, lastActivityAtMs: 200 }), byTime.traktor), 1);

  const baseline = noteRead({}, bot({ unreadCount: 2 }));
  assert.equal(displayedUnread(bot({ unreadCount: 2 }), baseline.traktor), 0);
  assert.equal(displayedUnread(bot({ unreadCount: 3 }), baseline.traktor), 1);
});

test("reading again while new replies arrive moves the watermark forward", () => {
  let marks: ReadMarks = noteRead({}, bot({ unreadCount: 3, lastMessageId: "m1" }), { tailEntryId: "t1" });
  marks = noteRead(marks, bot({ unreadCount: 4, lastMessageId: "m2" }), { tailEntryId: "t2" });
  assert.equal(marks.traktor?.marker, "m2");
  assert.equal(marks.traktor?.tailEntryId, "t2");
  assert.equal(displayedUnread(bot({ unreadCount: 4, lastMessageId: "m2" }), marks.traktor), 0);
  assert.equal(displayedUnread(bot({ unreadCount: 5, lastMessageId: "m3" }), marks.traktor), 1);
});

test("an acknowledged read stays acknowledged for the same position only", () => {
  let marks = noteRead({}, bot({ unreadCount: 1, lastMessageId: "m1" }), { serverAck: true });
  marks = noteRead(marks, bot({ unreadCount: 1, lastMessageId: "m1" }));
  assert.equal(marks.traktor?.serverAck, true);
  marks = noteRead(marks, bot({ unreadCount: 2, lastMessageId: "m2" }));
  assert.equal(marks.traktor?.serverAck, false);
});

test("pruneReadMarks remembers when the host itself reports the chat read", () => {
  const marks = noteRead({}, bot({ unreadCount: 3, lastMessageId: "m1" }));
  const pruned = pruneReadMarks(marks, [bot({ lastMessageId: "m1" })]);
  assert.equal(pruned.traktor?.serverAck, true);
  assert.equal(pruneReadMarks(pruned, [bot({ lastMessageId: "m1" })]), pruned);
  assert.equal(pruneReadMarks(marks, [bot({ unreadCount: 3, lastMessageId: "m1" })]), marks);
});

test("read watermarks persist in the cache dir and survive corrupt files", () => {
  const dir = mkdtempSync(join(tmpdir(), "grok-tui-read-"));
  try {
    const io = { cacheDir: dir };
    assert.deepEqual(loadReadMarks("k1", io), {});
    const marks = noteRead({}, bot({ unreadCount: 3, lastMessageId: "m1" }), { tailEntryId: "t1", serverAck: true, nowMs: 5 });
    assert.equal(saveReadMarks("k1", marks, io), true);
    assert.deepEqual(loadReadMarks("k1", io), marks);
    assert.deepEqual(loadReadMarks("k2", io), {});
    assert.ok(readStatePath("k1", io).startsWith(dir));
    assert.ok(readFileSync(readStatePath("k1", io), "utf8").includes("m1"));
    writeFileSync(readStatePath("k1", io), "{not json");
    assert.deepEqual(loadReadMarks("k1", io), {});
    // Key cannot escape the cache dir.
    assert.equal(readStatePath("../../etc", io), join(dir, "read-state-etc.json"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("transcriptTailId skips trailing tool markers", () => {
  const turns: ChatTurn[] = [
    { id: "u1", role: "user", speaker: "me", text: "hi" },
    { id: "a1", entryId: "e-a1", role: "assistant", speaker: "bot", text: "hello" },
    { id: "tool1", role: "tool", speaker: "tool", text: "" },
  ];
  assert.equal(transcriptTailId(turns), "e-a1");
  assert.equal(transcriptTailId([]), undefined);
});

test("gateway markAgentRead posts setAgentUnread with isUnread false", async () => {
  const calls: Array<{ url: string; body: unknown }> = [];
  const client = new HttpHostClient({
    gatewayUrl: "http://127.0.0.1:1340",
    token: "t",
    source: "gateway",
    fetch: (async (input: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(input), body: JSON.parse(String(init?.body ?? "{}")) });
      return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch,
  });
  await client.markAgentRead("traktor");
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.url, "http://127.0.0.1:1340/api/setAgentUnread");
  assert.deepEqual(calls[0]?.body, { id: "traktor", isUnread: false, markFollowedThreadsRead: true });
});

test("gateway markAgentRead failure surfaces as an error the caller can swallow", async () => {
  const client = new HttpHostClient({
    gatewayUrl: "http://127.0.0.1:1340",
    token: "t",
    source: "gateway",
    fetch: (async () => new Response("nope", { status: 500 })) as typeof fetch,
  });
  await assert.rejects(() => client.markAgentRead("traktor"));
});

test("mock host markAgentRead clears that bot's unread count", async () => {
  const mock = new MockHostClient({
    agents: [
      { id: "a", name: "A", isGroup: false, unreadCount: 2 },
      { id: "b", name: "B", isGroup: false, unreadCount: 1 },
    ],
  });
  await mock.markAgentRead("a");
  const rows = await mock.listAgents();
  assert.equal(rows.find((row) => row.id === "a")?.unreadCount, undefined);
  assert.equal(rows.find((row) => row.id === "b")?.unreadCount, 1);
});
