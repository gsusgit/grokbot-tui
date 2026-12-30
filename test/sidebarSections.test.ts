import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import React from "react";
import { render } from "ink";
import { openHostClient } from "../src/client/factory.js";
import {
  readRosterCache,
  readRosterSectionsCache,
  rosterCachePath,
  writeRosterCache,
} from "../src/client/rosterCache.js";
import { ENSURE_SANDBOX_URL } from "../src/client/sandbox.js";
import {
  fetchSidebarSections,
  loadSidebarSections,
  SIDEBAR_SECTIONS_URL,
} from "../src/client/sidebarSections.js";
import { asAgentRow } from "../src/client/transcript.js";
import type { Agent, SidebarSection } from "../src/client/types.js";
import type { AppConfig } from "../src/config.js";
import { pollRosterSnapshot } from "../src/tui/chatPoll.js";
import { Picker } from "../src/tui/Picker.js";
import { pickerItems, pickerRows, sameRoster, visiblePickerRows } from "../src/tui/roster.js";

const bot = (id: string, extra: Partial<Agent> = {}): Agent => ({ id, name: id, isGroup: false, ...extra });

const agents: Agent[] = [
  bot("hidden", { isHiddenFromSidebar: true, isRemovedFromSidebar: true }),
  bot("loose"),
  bot("b2"),
  bot("channel", { isGroup: true, memberIds: ["hidden"] }),
  bot("a1"),
  bot("a2"),
  bot("b1"),
  bot("removed", { isRemovedFromSidebar: true }),
  bot("hidden-loose", { isHiddenFromSidebar: true }),
];

const sections: SidebarSection[] = [
  { id: "s-b", name: "Second", agentIds: ["b2", "hidden", "b1", "deleted"] },
  { id: "__agents__", name: "Unassigned", agentIds: [] },
  { id: "empty", name: "Empty", agentIds: [] },
  { id: "s-a", name: "First", agentIds: ["a2", "a1", "channel"] },
];

function layout(list: Agent[], groups?: SidebarSection[]): string[] {
  return pickerRows(list, groups)
    .filter((row) => row.kind !== "spacer")
    .map((row) => (row.kind === "heading" ? "# " + row.title : row.kind === "item" ? row.agent.id : ""));
}

const ids = (list: Agent[]): string[] => list.map((agent) => agent.id);
const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const config: AppConfig = { mock: false, pollIntervalMs: 1000 };

test("asAgentRow preserves hidden and removed sidebar flags independently", () => {
  assert.deepEqual(
    asAgentRow({ id: "a", name: "Ada", isHiddenFromSidebar: true, isRemovedFromSidebar: false }),
    { id: "a", name: "Ada", isGroup: false, isHiddenFromSidebar: true, isRemovedFromSidebar: false },
  );
  assert.deepEqual(
    asAgentRow({ id: "b", name: "Bea", isHiddenFromSidebar: false, isRemovedFromSidebar: true }),
    { id: "b", name: "Bea", isGroup: false, isHiddenFromSidebar: false, isRemovedFromSidebar: true },
  );
  assert.deepEqual(asAgentRow({ id: "c", name: "Cal" }), { id: "c", name: "Cal", isGroup: false });
  assert.deepEqual(
    asAgentRow({ id: "d", name: "Dan", isHiddenFromSidebar: "true", isRemovedFromSidebar: 1 }),
    { id: "d", name: "Dan", isGroup: false },
  );
});

test("picker groups by backend sections and puts hidden bots once at the bottom", () => {
  const before = structuredClone(agents);
  assert.deepEqual(layout(agents, sections), [
    "# Second", "b2", "b1",
    "# Bots", "loose", "removed",
    "# First", "a2", "a1",
    "# Channels", "channel",
    "# Hidden Bots", "hidden", "hidden-loose",
  ]);
  assert.deepEqual(ids(pickerItems(agents, sections)), [
    "b2", "b1", "loose", "removed", "a2", "a1", "channel", "hidden", "hidden-loose",
  ]);
  assert.deepEqual(agents, before, "the underlying roster keeps hidden bots for --agent, mentions and channels");
});

test("picker skips empty and hidden-only sections, duplicates, and places remaining bots last", () => {
  const list = [bot("a"), bot("b"), bot("h", { isHiddenFromSidebar: true }), bot("c"), bot("d")];
  assert.deepEqual(
    layout(list, [
      { id: "one", name: "One", agentIds: ["c", "a"] },
      { id: "two", name: "Two", agentIds: ["a", "b"] },
      { id: "three", name: "Three", agentIds: ["h"] },
      { id: "four", name: "Four", agentIds: [] },
    ]),
    ["# One", "c", "a", "# Two", "b", "# Bots", "d", "# Hidden Bots", "h"],
  );
  assert.deepEqual(
    layout([bot("a"), bot("b"), bot("c")], [
      { id: "__agents__", name: "Unassigned", agentIds: ["c"] },
      { id: "one", name: "One", agentIds: ["a"] },
    ]),
    ["# Bots", "c", "b", "# One", "a"],
  );
  assert.deepEqual(
    layout([bot("h", { isHiddenFromSidebar: true }), bot("room", { isGroup: true, isHiddenFromSidebar: true })], sections),
    ["# Hidden Bots", "h", "room"],
  );
});

test("picker falls back to Bots and Channels while still separating hidden bots", () => {
  const expected = [
    "# Bots", "loose", "b2", "a1", "a2", "b1", "removed",
    "# Channels", "channel",
    "# Hidden Bots", "hidden", "hidden-loose",
  ];
  assert.deepEqual(layout(agents), expected);
  assert.deepEqual(layout(agents, []), expected);
  assert.deepEqual(layout(agents, [{ id: "__agents__", name: "Unassigned", agentIds: [] }]), expected);
  assert.deepEqual(ids(pickerItems(agents)), expected.filter((line) => !line.startsWith("# ")));
  assert.deepEqual(pickerRows([], []), []);
});

test("every grouped picker item can be scrolled into view", () => {
  const rows = pickerRows(agents, sections);
  for (const agent of pickerItems(agents, sections)) {
    const visible = visiblePickerRows(rows, agent.id, 4);
    assert.ok(visible.some((row) => row.kind === "item" && row.agent.id === agent.id));
  }
});

test("sameRoster detects changes to either sidebar visibility flag", () => {
  const a = bot("a");
  assert.equal(sameRoster([a], [bot("a", { isHiddenFromSidebar: true })]), false);
  assert.equal(sameRoster([a], [bot("a", { isRemovedFromSidebar: true })]), false);
  assert.equal(sameRoster([bot("a", { isHiddenFromSidebar: true })], [a]), false);
  assert.equal(sameRoster([a], [bot("a", { isHiddenFromSidebar: false })]), true);
});

test("roster cache round-trips sections and hidden flags without unrelated settings", () => {
  const dir = mkdtempSync(join(tmpdir(), "grok-tui-sections-"));
  try {
    const io = { cacheDir: dir };
    const list = [
      bot("a", { isHiddenFromSidebar: true, isRemovedFromSidebar: true }),
      bot("b", { isHiddenFromSidebar: false, isRemovedFromSidebar: false }),
    ];
    const extra = [{ id: "s", name: "Work", agentIds: ["b", "a"], unrelated: "private-setting" }];
    assert.equal(writeRosterCache("k", list, io, extra), true);
    assert.deepEqual(readRosterCache("k", io), list);
    assert.deepEqual(readRosterSectionsCache("k", io), [{ id: "s", name: "Work", agentIds: ["b", "a"] }]);
    assert.deepEqual(
      pickerRows(readRosterCache("k", io)!, readRosterSectionsCache("k", io)),
      pickerRows(list, [{ id: "s", name: "Work", agentIds: ["b", "a"] }]),
    );
    const path = rosterCachePath("k", io);
    const disk = JSON.parse(readFileSync(path, "utf8"));
    assert.deepEqual(Object.keys(disk).sort(), ["agents", "savedAtMs", "sections", "version"]);
    assert.equal(readFileSync(path, "utf8").includes("private-setting"), false);

    writeRosterCache("k", list, io);
    assert.equal(readRosterSectionsCache("k", io).length, 1);
    writeRosterCache("k", list, io, []);
    assert.deepEqual(readRosterSectionsCache("k", io), []);
    assert.equal("sections" in JSON.parse(readFileSync(path, "utf8")), false);

    writeFileSync(path, JSON.stringify({ version: 1, savedAtMs: 1, agents: list }));
    assert.deepEqual(readRosterCache("k", io), list);
    assert.deepEqual(readRosterSectionsCache("k", io), []);
    writeFileSync(path, "{bad");
    assert.deepEqual(readRosterSectionsCache("k", io), []);
    assert.deepEqual(readRosterSectionsCache("missing", io), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("sidebar sections use the saved desktop login and discard unrelated settings", async () => {
  let calls = 0;
  const result = await fetchSidebarSections({
    account: { token: "cursor-token", teamId: "42" },
    clientVersion: "1.2.3",
    fetch: async (input, init) => {
      calls++;
      assert.equal(String(input), "https://api2.cursor.sh/aiserver.v1.GrokBotService/GetGrokBotUserRuntimeSettings");
      assert.equal(init?.method, "POST");
      assert.equal(init?.body, "{}");
      assert.equal(init?.redirect, "error");
      const headers = new Headers(init?.headers);
      assert.equal(headers.get("authorization"), "Bearer cursor-token");
      assert.equal(headers.get("content-type"), "application/json");
      assert.equal(headers.get("connect-protocol-version"), "1");
      assert.equal(headers.get("x-cursor-client-type"), "sand");
      assert.equal(headers.get("x-cursor-client-version"), "1.2.3");
      assert.equal(headers.get("x-sand-box-namespace"), "prod");
      assert.equal(headers.get("x-cursor-team-id"), "42");
      assert.ok(headers.get("x-request-id"));
      assert.equal(headers.get("x-anyrun-port-token"), null);
      return json({
        settings: {
          autoReviewInstructions: "private-setting",
          sidebarSections: {
            sections: [
              { id: "s", name: "Work", agentIds: ["a"], extra: "discard" },
              { id: "__agents__", name: "Unassigned" },
              { id: "bad" },
              null,
            ],
          },
        },
      });
    },
  });
  assert.equal(calls, 1);
  assert.deepEqual(result, [
    { id: "s", name: "Work", agentIds: ["a"] },
    { id: "__agents__", name: "Unassigned", agentIds: [] },
  ]);
});

test("unavailable sidebar sections return an empty list for the fallback layout", async () => {
  const account = { token: "cursor-token" };
  const failures: Array<typeof fetch> = [
    async () => json({ error: "denied" }, 401),
    async () => json({}, 500),
    async () => { throw new Error("network"); },
    async () => new Response("not json"),
    async () => json({}),
    async () => json({ settings: { sidebarSections: { sections: [] } } }),
  ];
  for (const fetch of failures) {
    const result = await fetchSidebarSections({ account, fetch });
    assert.deepEqual(result, []);
    assert.deepEqual(pickerRows(agents, result), pickerRows(agents));
  }
  assert.deepEqual(
    await fetchSidebarSections({
      account: null,
      fetch: async () => { throw new assert.AssertionError({ message: "must not fetch" }); },
    }),
    [],
  );
  assert.deepEqual(await loadSidebarSections({ loadAccount: async () => { throw new Error("keychain"); } }), []);
  assert.deepEqual(await loadSidebarSections({ loadAccount: () => new Promise(() => {}), timeoutMs: 10 }), []);
  let aborted = false;
  assert.deepEqual(
    await loadSidebarSections({
      loadAccount: async () => account,
      timeoutMs: 10,
      fetch: async (_input, init) => {
        init?.signal?.addEventListener("abort", () => { aborted = true; });
        return new Promise<Response>(() => {});
      },
    }),
    [],
  );
  assert.equal(aborted, true);
});

test("desktop client fetches sections only on request; chat polling and token-only clients do not", async () => {
  const urls: string[] = [];
  const tokens: string[] = [];
  let token = "first-login";
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    urls.push(url);
    if (url === ENSURE_SANDBOX_URL) {
      return json({ gatewayUrl: "https://box-pod.us1.cursorvm.com", gatewayToken: "box-token", podId: "pod" });
    }
    if (url === SIDEBAR_SECTIONS_URL) {
      tokens.push(new Headers(init?.headers).get("authorization") ?? "");
      return json({ settings: { sidebarSections: { sections } } });
    }
    return json([{ id: "a", name: "Ada", isHiddenFromSidebar: true }]);
  };
  const client = await openHostClient({
    config,
    fetch: fetchImpl,
    loadCursorAccount: async () => ({ token }),
  });
  await client.listAgents();
  await pollRosterSnapshot({ client });
  assert.equal(urls.filter((url) => url === SIDEBAR_SECTIONS_URL).length, 0);

  assert.deepEqual(await client.getSidebarSections!(), sections);
  token = "rotated-login";
  assert.deepEqual(await client.getSidebarSections!(), sections);
  assert.deepEqual(tokens, ["Bearer first-login", "Bearer rotated-login"]);

  urls.length = 0;
  const explicit = await openHostClient({
    config,
    token: "env-token",
    fetch: fetchImpl,
    loadCursorAccount: async () => ({ token }),
  });
  assert.equal((await explicit.listAgents())[0]?.isHiddenFromSidebar, true);
  assert.deepEqual(await explicit.getSidebarSections!(), []);
  assert.deepEqual(urls, ["http://127.0.0.1:1340/api/listAgents"]);
});

test("lobby picker navigates and opens bots in the displayed section order", async () => {
  const frames: string[] = [];
  const stdout: any = new EventEmitter();
  Object.assign(stdout, {
    columns: 80, rows: 40, isTTY: true,
    write: (s: string) => { frames.push(s); return true; },
  });
  const stdin: any = new EventEmitter();
  let pending = "";
  Object.assign(stdin, {
    isTTY: true,
    setRawMode: () => stdin,
    setEncoding: () => stdin,
    resume: () => stdin,
    pause: () => stdin,
    ref: () => stdin,
    unref: () => stdin,
    read: () => { const p = pending; pending = ""; return p || null; },
  });
  const stderr: any = new EventEmitter();
  Object.assign(stderr, { columns: 80, rows: 40, isTTY: true, write: () => true });
  const selected: string[] = [];
  const instance = render(
    React.createElement(Picker, {
      agents,
      sections,
      onSelect: (agent: Agent) => { selected.push(agent.id); },
      onRefresh: () => {},
    }),
    { stdout, stdin, stderr, debug: true, patchConsole: false, exitOnCtrlC: false },
  );
  const send = async (data: string) => {
    pending += data;
    stdin.emit("readable");
    await new Promise((resolve) => setTimeout(resolve, 30));
  };
  try {
    await new Promise((resolve) => setTimeout(resolve, 50));
    const expected = pickerItems(agents, sections);
    for (let i = 0; i < expected.length; i++) {
      await send("\r");
      await send("\u001b[B");
    }
    await send("\u001b[A");
    await send("\r");
    assert.deepEqual(selected, [...ids(expected), expected.at(-1)!.id]);
    const output = frames.join("").replace(/\u001b\[[0-9;?]*[A-Za-z]/g, "");
    assert.ok(output.includes("Hidden Bots"));
    assert.ok(output.indexOf("Second") < output.indexOf("First"));
    assert.ok(output.indexOf("Channels") < output.indexOf("Hidden Bots"));
  } finally {
    instance.unmount();
  }
});
