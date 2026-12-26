import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChatTurn } from "../src/client/types.js";
import {
  adjustScrollOffset,
  agentLabel,
  alignBlockEnd,
  chromeRows,
  HEADER_ROWS,
  ANSWERING_INDICATOR_ROWS,
  gapAfterTurn,
  MESSAGE_WRAP_RATIO,
  speakerLabel,
  speakerColor,
  SPEAKER_COLORS,
  TRANSCRIPT_JUSTIFY,
  TRANSCRIPT_PAD_BOTTOM,
  transcriptInnerHeight,
  transcriptPadBottom,
  USER_BLOCK_PAD_X,
  turnsToRows,
  visibleTranscript,
  scrollbarCells,
  scrollbarThumb,
  wrapLine,
  wrapText,
  wrapWidth,
} from "../src/tui/layout.ts";

test("wrapLine breaks on spaces and hard-wraps long tokens", () => {
  assert.deepEqual(wrapLine("hello world", 5), ["hello", "world"]);
  assert.deepEqual(wrapLine("abcdefghij", 4), ["abcd", "efgh", "ij"]);
  assert.deepEqual(wrapLine("", 8), [""]);
});

test("wrapText keeps explicit newlines", () => {
  assert.deepEqual(wrapText("a\nb\n\nc", 10), ["a", "b", "", "c"]);
});

test("turnsToRows budgets a long reply by wrapped lines, not turns", () => {
  const turns: ChatTurn[] = [
    { id: "1", role: "user", speaker: "you", text: "hi" },
    {
      id: "2",
      role: "assistant",
      speaker: "Dev",
      text: "one two three four five six seven eight nine ten",
    },
  ];
  const rows = turnsToRows(turns, 12, "Dev");
  const speakers = rows.filter((row) => row.kind === "speaker");
  assert.equal(speakers.length, 0, "1:1 chats hide you/bot speaker labels");
  const body = rows.filter((row) => row.kind === "body");
  assert.ok(body.length > 1, "long assistant text should wrap onto several lines");
  const clipped = visibleTranscript(rows, 4).rows;
  assert.equal(clipped.length, 3);
  assert.equal(clipped.some((row) => row.kind === "speaker" && row.text.trim() === "you"), false);
  assert.ok(clipped.some((row) => row.kind === "body"));
});

test("visibleTranscript keeps the end of a single overflowing turn", () => {
  const turns: ChatTurn[] = [
    { id: "1", role: "assistant", speaker: "Dev", text: "alpha beta gamma delta epsilon" },
  ];
  const rows = turnsToRows(turns, 6, "Dev");
  const clipped = visibleTranscript(rows, 3).rows;
  assert.equal(clipped.length, 2);
  assert.equal(clipped[0]?.kind === "speaker", false);
});

test("visibleTranscript reserves a line when clipping a long last reply", () => {
  const turns: ChatTurn[] = [
    { id: "1", role: "user", speaker: "you", text: "hi" },
    { id: "2", role: "assistant", speaker: "Dev", text: "one two three four five six seven eight nine ten" },
  ];
  const rows = turnsToRows(turns, 12, "Dev");
  const view = visibleTranscript(rows, 4);
  assert.equal(view.clipped, true);
  assert.equal(view.rows.length, 3);
  assert.equal(
    view.rows.some((row) => row.kind === "speaker" && row.text.trim() === "you"),
    false,
  );
});

test("agentLabel hides ids unless names collide", () => {
  const ada = { id: "11111111-1111-4111-8111-111111111111", name: "Ada" };
  const bea = { id: "22222222-2222-4222-8222-222222222222", name: "Bea" };
  const ada2 = { id: "33333333-3333-4333-8333-333333333333", name: "Ada" };
  assert.equal(agentLabel(ada, [ada, bea]), "Ada");
  assert.match(agentLabel(ada, [ada, ada2]), /^Ada · /);
  assert.doesNotMatch(agentLabel(ada, [ada, ada2]), /11111111-1111/);
});

test("agentLabel appends title when present", () => {
  const ada = { id: "ada", name: "Ada", title: "Ops lead" };
  assert.equal(agentLabel(ada, [ada]), "Ada · Ops lead");
});

test("tool role turns stay out of the transcript pane", () => {
  const rows = turnsToRows(
    [
      { id: "1", role: "user", speaker: "you", text: "go" },
      { id: "2", role: "tool", speaker: "Ada", text: "" },
      { id: "3", role: "assistant", speaker: "Ada", text: "done" },
    ],
    40,
    "Ada",
  );
  assert.equal(
    rows.some((row) => row.role === "tool"),
    false,
  );
  assert.ok(rows.some((row) => row.text.includes("done")));
});

test("transcript inner height leaves room for chrome and a bottom padding row", () => {
  assert.equal(transcriptInnerHeight(24) > 10, true);
  assert.ok(transcriptInnerHeight(24) < 24);
  assert.ok(transcriptInnerHeight(24, 5) < transcriptInnerHeight(24, 1));
  const outer = 24 - chromeRows();
  // Borderless transcript: only the bottom pad is reserved.
  assert.equal(transcriptInnerHeight(24), Math.max(1, outer - TRANSCRIPT_PAD_BOTTOM));
  assert.equal(transcriptPadBottom(false), TRANSCRIPT_PAD_BOTTOM);
  assert.equal(transcriptPadBottom(true), TRANSCRIPT_PAD_BOTTOM);
  assert.equal(
    transcriptInnerHeight(24, 1, transcriptPadBottom(true)),
    transcriptInnerHeight(24, 1, transcriptPadBottom(false)),
  );
});

test("assistant send-message turns keep the body without a 1:1 speaker label", () => {
  const turns: ChatTurn[] = [
    { id: "1", role: "assistant", speaker: "send-message", text: "hello from the bot" },
  ];
  const rows = turnsToRows(turns, 40, "Dev");
  const speakers = rows.filter((row) => row.kind === "speaker");
  assert.equal(speakers.length, 0);
  assert.equal(
    rows.some((row) => /send-message|SendMessage|thinking/i.test(row.text)),
    false,
  );
  assert.ok(rows.some((row) => row.kind === "body" && row.text.includes("hello from the bot")));
});

test("user rows and assistant rows both align start (left)", () => {
  const turns: ChatTurn[] = [
    { id: "1", role: "user", speaker: "you", text: "hi there" },
    { id: "2", role: "assistant", speaker: "send-message", text: "hello" },
  ];
  const rows = turnsToRows(turns, 20, "Dev");
  const user = rows.filter((row) => row.role === "user" && row.kind !== "empty");
  const bot = rows.filter((row) => row.role === "assistant" && row.kind !== "empty");
  assert.ok(user.length > 0 && user.every((row) => row.align === "start"));
  assert.ok(bot.length > 0 && bot.every((row) => row.align === "start"));
  assert.equal(
    rows.some((row) => row.kind === "speaker"),
    false,
  );
});

function firstContentCol(text: string): number {
  return text.search(/\S/);
}

test("short user line and wrapped user turn share one left column; assistant starts at 0", () => {
  const short = turnsToRows(
    [
      { id: "1", role: "user", speaker: "you", text: "hi" },
      { id: "2", role: "assistant", speaker: "Dev", text: "hello" },
    ],
    40,
    "Dev",
  );
  const hi = short.find((row) => row.kind === "body" && row.role === "user");
  const hello = short.find((row) => row.kind === "body" && row.role === "assistant");
  assert.ok(hi && hello);
  assert.equal(hi.text, "hi");
  assert.equal(firstContentCol(hi.text), 0);
  assert.equal(hello.text, "hello");
  assert.equal(firstContentCol(hello.text), 0);

  const wrapped = turnsToRows(
    [
      { id: "1", role: "user", speaker: "you", text: "hello this is a longer message of mine" },
      { id: "2", role: "assistant", speaker: "Dev", text: "ok" },
    ],
    20,
    "Dev",
  );
  const userBodies = wrapped.filter((row) => row.kind === "body" && row.role === "user");
  const bot = wrapped.find((row) => row.kind === "body" && row.role === "assistant");
  assert.ok(userBodies.length > 1, "user turn should wrap onto several lines");
  const starts = userBodies.map((row) => firstContentCol(row.text));
  assert.ok(starts.every((col) => col === 0), "user lines start at the left edge");
  assert.ok(userBodies.every((row) => row.text === row.text.trimStart()));
  assert.equal(bot?.text, "ok");
  assert.equal(firstContentCol(bot?.text ?? ""), 0);
});

test("alignBlockEnd pads every line by the same amount", () => {
  assert.deepEqual(alignBlockEnd(["hi", "hello"], 8), ["   hi", "   hello"]);
  assert.deepEqual(alignBlockEnd(["abcdefgh"], 8), ["abcdefgh"]);
});

test("empty thinking turns are skipped but send-message bodies are kept", () => {
  const turns: ChatTurn[] = [
    { id: "1", role: "assistant", speaker: "thinking", text: "" },
    { id: "2", role: "assistant", speaker: "send-message", text: "visible reply" },
  ];
  const rows = turnsToRows(turns, 40, "Dev");
  assert.equal(
    rows.some((row) => row.kind === "speaker" && row.text === "thinking"),
    false,
  );
  assert.ok(rows.some((row) => row.kind === "body" && row.text === "visible reply"));
});

test("user text that fits the pane is a single left-aligned line", () => {
  const rows = turnsToRows([{ id: "1", role: "user", speaker: "you", text: "hello there" }], 40, "Dev");
  const bodies = rows.filter((row) => row.kind === "body");
  assert.equal(bodies.length, 1);
  assert.equal(bodies[0]?.text, "hello there");
});

test("only strings longer than 90% of the pane wrap, on both sides", () => {
  const pane = 40;
  const col = wrapWidth(pane);
  assert.equal(col, Math.max(1, Math.floor(pane * MESSAGE_WRAP_RATIO)));
  const userFits = turnsToRows([{ id: "1", role: "user", speaker: "you", text: "x".repeat(col) }], pane, "Dev");
  assert.equal(userFits.filter((row) => row.kind === "body").length, 1);
  const userWraps = turnsToRows(
    [{ id: "1", role: "user", speaker: "you", text: "x".repeat(col + 1) }],
    pane,
    "Dev",
  );
  assert.ok(userWraps.filter((row) => row.kind === "body").length > 1);
  const botFits = turnsToRows(
    [{ id: "1", role: "assistant", speaker: "Dev", text: "x".repeat(col) }],
    pane,
    "Dev",
  );
  assert.equal(botFits.filter((row) => row.kind === "body").length, 1);
  const botWraps = turnsToRows(
    [{ id: "1", role: "assistant", speaker: "Dev", text: "x".repeat(col + 1) }],
    pane,
    "Dev",
  );
  assert.ok(botWraps.filter((row) => row.kind === "body").length > 1);
});

test("visibleTranscript offset 0 sticks to the bottom", () => {
  const turns: ChatTurn[] = [];
  for (let i = 0; i < 12; i += 1) {
    turns.push({ id: String(i), role: "assistant", speaker: "Dev", text: `line-${i}` });
  }
  const rows = turnsToRows(turns, 40, "Dev");
  const bottom = visibleTranscript(rows, 6, 0);
  assert.equal(bottom.pinned, true);
  assert.equal(bottom.moreBelow, false);
  assert.ok(bottom.rows.some((row) => row.text.includes("line-11")));
  assert.equal(
    bottom.rows.some((row) => row.kind === "body" && row.text.includes("line-0")),
    false,
  );
});

test("scrolled-up offset hides the latest rows", () => {
  const turns: ChatTurn[] = [];
  for (let i = 0; i < 12; i += 1) {
    turns.push({ id: String(i), role: "assistant", speaker: "Dev", text: `line-${i}` });
  }
  const rows = turnsToRows(turns, 40, "Dev");
  const up = visibleTranscript(rows, 6, 8);
  assert.equal(up.pinned, false);
  assert.equal(up.moreBelow, true);
  assert.equal(
    up.rows.some((row) => row.kind === "body" && row.text.includes("line-11")),
    false,
  );
});

test("adjustScrollOffset stays pinned at 0 when new rows arrive", () => {
  assert.equal(
    adjustScrollOffset({ offset: 0, prevRowCount: 10, nextRowCount: 16, budget: 6 }),
    0,
  );
});

test("adjustScrollOffset grows with new rows so poll does not reset a scrolled view", () => {
  const next = adjustScrollOffset({ offset: 5, prevRowCount: 20, nextRowCount: 24, budget: 6 });
  assert.equal(next, 9);
  assert.notEqual(next, 0);
});

test("image turns render a placeholder; text-only turns do not", () => {
  const withImage = turnsToRows(
    [{ id: "1", role: "user", speaker: "you", text: "", images: [{ alt: "shot.png" }] }],
    40,
    "Dev",
  );
  const imageRow = withImage.find((row) => row.kind === "image");
  assert.ok(imageRow);
  assert.equal(imageRow.align, "start");
  assert.match(imageRow.text, /\[image\]/);
  assert.match(imageRow.text, /shot\.png/);
  const textOnly = turnsToRows([{ id: "1", role: "user", speaker: "you", text: "hi" }], 40, "Dev");
  assert.equal(
    textOnly.some((row) => row.kind === "image"),
    false,
  );
});

test("layout has no bubble chrome on turns; 1:1 uses two empties, rooms one", () => {
  const oneToOne = turnsToRows(
    [
      { id: "1", role: "user", speaker: "you", text: "hi" },
      { id: "2", role: "assistant", speaker: "Dev", text: "hello" },
    ],
    40,
    "Dev",
  );
  assert.deepEqual(
    oneToOne.map((row) => row.kind),
    ["pad", "body", "pad", "empty", "empty", "body"],
  );

  const room = turnsToRows(
    [
      { id: "u", role: "user", speaker: "you", text: "hi" },
      { id: "d", role: "assistant", speaker: "send-message", speakerId: "dev-id", text: "on it" },
    ],
    40,
    {
      agentName: "project X",
      isGroup: true,
      members: [{ id: "dev-id", name: "Dev" }],
    },
  );
  assert.deepEqual(
    room.map((row) => row.kind),
    ["pad", "body", "pad", "empty", "speaker", "body"],
  );
});

test("long user and assistant lines wrap at 90% of the pane; short user starts at the left", () => {
  const pane = 40;
  const col = wrapWidth(pane);
  assert.equal(MESSAGE_WRAP_RATIO, 0.9);
  assert.equal(col, 36);
  const long = "y".repeat(col + 8);
  const rows = turnsToRows(
    [
      { id: "1", role: "user", speaker: "you", text: long },
      { id: "2", role: "assistant", speaker: "Dev", text: long },
    ],
    pane,
    "Dev",
  );
  const userBodies = rows.filter((row) => row.kind === "body" && row.role === "user");
  const botBodies = rows.filter((row) => row.kind === "body" && row.role === "assistant");
  assert.ok(userBodies.length > 1);
  assert.ok(botBodies.length > 1);
  assert.ok(userBodies.every((row) => row.text.trimStart().length <= col));
  assert.ok(botBodies.every((row) => row.text.length <= col));
  assert.ok(userBodies.some((row) => row.text.length === col), "longest user line is the 90% column");
  assert.equal(firstContentCol(userBodies[0]?.text ?? "x"), 0);
  assert.ok(botBodies.some((row) => row.text.length === col));
  assert.equal(firstContentCol(botBodies[0]?.text ?? "x"), 0);

  const short = turnsToRows([{ id: "s", role: "user", speaker: "you", text: "hi" }], pane, "Dev");
  const hi = short.find((row) => row.kind === "body");
  assert.ok(hi);
  assert.equal(hi.text, "hi");
  assert.equal(firstContentCol(hi.text), 0);
});

test("consecutive assistant turns have one blank; consecutive user blocks one plain row; user↔assistant two in 1:1", () => {
  const twoBots = turnsToRows(
    [
      { id: "1", role: "assistant", speaker: "Dev", text: "first" },
      { id: "2", role: "assistant", speaker: "Dev", text: "second" },
    ],
    40,
    "Dev",
  );
  assert.deepEqual(
    twoBots.map((row) => row.kind),
    ["body", "empty", "body"],
  );

  const twoUsers = turnsToRows(
    [
      { id: "1", role: "user", speaker: "you", text: "one" },
      { id: "2", role: "user", speaker: "you", text: "two" },
    ],
    40,
    "Dev",
  );
  assert.deepEqual(
    twoUsers.map((row) => row.kind),
    ["pad", "body", "pad", "empty", "pad", "body", "pad"],
  );

  const userThenBot = turnsToRows(
    [
      { id: "1", role: "user", speaker: "you", text: "hi" },
      { id: "2", role: "assistant", speaker: "Dev", text: "hello" },
    ],
    40,
    "Dev",
  );
  assert.deepEqual(
    userThenBot.map((row) => row.kind),
    ["pad", "body", "pad", "empty", "empty", "body"],
  );

  const roomSameSide = turnsToRows(
    [
      { id: "d1", role: "assistant", speaker: "send-message", speakerId: "dev-id", text: "a" },
      { id: "d2", role: "assistant", speaker: "send-message", speakerId: "dev-id", text: "b" },
    ],
    40,
    {
      agentName: "project X",
      isGroup: true,
      members: [{ id: "dev-id", name: "Dev" }],
    },
  );
  assert.deepEqual(
    roomSameSide.map((row) => row.kind),
    ["speaker", "body", "empty", "speaker", "body"],
  );
});

test("gapAfterTurn encodes 1:1 vs room and same-side rules", () => {
  assert.equal(gapAfterTurn("user", "assistant", false), 2);
  assert.equal(gapAfterTurn("assistant", "user", false), 2);
  assert.equal(gapAfterTurn("assistant", "assistant", false), 1);
  assert.equal(gapAfterTurn("user", "user", false), 0);
  assert.equal(gapAfterTurn("user", "assistant", true), 1);
  assert.equal(gapAfterTurn("assistant", "assistant", true), 1);
  assert.equal(gapAfterTurn("user", "user", true), 0);
  assert.equal(gapAfterTurn("assistant", undefined, false), 0);
});

test("transcript pane pins content to the bottom of the frame", () => {
  assert.equal(TRANSCRIPT_JUSTIFY, "flex-end");
});

test("idle transcript has a single bottom pad, not a trailing empty row", () => {
  assert.equal(transcriptPadBottom(false), 1);
  assert.equal(transcriptPadBottom(true), 1);
  const idle = turnsToRows(
    [
      { id: "1", role: "user", speaker: "you", text: "hi" },
      { id: "2", role: "assistant", speaker: "Dev", text: "hello" },
    ],
    40,
    "Dev",
  );
  assert.equal(idle.at(-1)?.kind, "body");
  assert.equal(idle.filter((row) => row.kind === "empty").length, 2);
});

test("1:1 rows have no speaker labels; channels label members only", () => {
  const oneToOne = turnsToRows(
    [
      { id: "1", role: "user", speaker: "you", text: "hi" },
      { id: "2", role: "assistant", speaker: "Dev", text: "hello" },
    ],
    40,
    "Dev",
  );
  assert.equal(
    oneToOne.some((row) => row.kind === "speaker"),
    false,
  );
  assert.ok(oneToOne.some((row) => row.kind === "body" && row.role === "user" && row.align === "start"));
  assert.ok(oneToOne.some((row) => row.kind === "body" && row.role === "assistant" && row.align === "start"));

  const ctx = {
    agentName: "project X",
    isGroup: true,
    members: [
      { id: "dev-id", name: "Dev" },
      { id: "chief-id", name: "Chief of Staff" },
    ],
  };
  const room = turnsToRows(
    [
      { id: "u", role: "user", speaker: "you", text: "hi" },
      { id: "d", role: "assistant", speaker: "send-message", speakerId: "dev-id", text: "on it" },
    ],
    40,
    ctx,
  );
  assert.deepEqual(
    room.filter((row) => row.kind === "speaker").map((row) => row.text.trim()),
    ["Dev"],
  );
  assert.equal(
    room.some((row) => row.kind === "speaker" && row.text.trim() === "you"),
    false,
  );
});

test("channel turns are labeled with member names, not the channel title or you", () => {
  const ctx = {
    agentName: "project X",
    isGroup: true,
    members: [
      { id: "dev-id", name: "Dev" },
      { id: "chief-id", name: "Chief of Staff" },
    ],
  };
  const turns: ChatTurn[] = [
    { id: "u", role: "user", speaker: "you", text: "@Dev ship it" },
    { id: "d", role: "assistant", speaker: "send-message", speakerId: "dev-id", text: "on it" },
    { id: "c", role: "assistant", speaker: "Chief of Staff", speakerId: "chief-id", text: "tracking" },
  ];
  const rows = turnsToRows(turns, 40, ctx);
  const speakers = rows.filter((row) => row.kind === "speaker").map((row) => row.text.trim());
  assert.deepEqual(speakers, ["Dev", "Chief of Staff"]);
  assert.equal(
    rows.some((row) => row.kind === "speaker" && row.text.includes("project X")),
    false,
  );
  assert.equal(speakerLabel(turns[1]!, ctx), "Dev");
  assert.equal(speakerLabel(turns[2]!, ctx), "Chief of Staff");
  assert.equal(speakerLabel(turns[0]!, ctx), "you");
});

test("speakerColor is stable per name and differs across common members", () => {
  assert.equal(speakerColor("Dev"), speakerColor("Dev"));
  assert.equal(speakerColor("  Dev "), speakerColor("dev"));
  assert.ok(SPEAKER_COLORS.includes(speakerColor("Dev")));
  assert.ok(SPEAKER_COLORS.includes(speakerColor("Chief of Staff")));
  assert.notEqual(speakerColor("Dev"), speakerColor("Chief of Staff"));
});

test("user turns are wrapped in background pad rows and wrap inside the horizontal padding", () => {
  const pane = 40;
  const rows = turnsToRows(
    [
      { id: "1", role: "user", speaker: "you", text: "hola" },
      { id: "2", role: "assistant", speaker: "Dev", text: "buenas" },
    ],
    pane,
    "Dev",
  );
  assert.deepEqual(
    rows.map((row) => row.kind),
    ["pad", "body", "pad", "empty", "empty", "body"],
  );
  assert.ok(rows.filter((row) => row.kind === "pad").every((row) => row.role === "user"));
  assert.equal(rows.some((row) => row.text.includes("▎")), false);

  const long = "palabra ".repeat(30).trim();
  const wrapped = turnsToRows([{ id: "3", role: "user", speaker: "you", text: long }], pane, "Dev");
  const bodies = wrapped.filter((row) => row.kind === "body");
  assert.ok(bodies.length > 1);
  assert.ok(
    bodies.every((row) => row.text.length <= pane - USER_BLOCK_PAD_X * 2),
    "user text leaves room for padding on both sides of the block",
  );

  const narrow = turnsToRows([{ id: "4", role: "user", speaker: "you", text: long }], 12, "Dev");
  assert.ok(narrow.filter((row) => row.kind === "body").every((row) => row.text.length <= 12 - USER_BLOCK_PAD_X * 2));
});

test("chromeRows counts the 2-row header, the bordered prompt box, the gap, and the footer", () => {
  assert.equal(HEADER_ROWS, 2);
  assert.equal(chromeRows(1), 2 + (1 + 2 + 2) + 1 + 1);
  assert.equal(chromeRows(4), 2 + (4 + 2 + 2) + 1 + 1);
  assert.equal(ANSWERING_INDICATOR_ROWS, 3);
  // header + transcript + prompt + footer fill the terminal exactly
  const rows = 24;
  const transcriptBox = rows - chromeRows(1);
  assert.equal(transcriptInnerHeight(rows, 1) + TRANSCRIPT_PAD_BOTTOM + chromeRows(1), rows);
  assert.equal(transcriptBox, transcriptInnerHeight(rows, 1) + TRANSCRIPT_PAD_BOTTOM);
});

test("scrollbarThumb hides when the transcript fits the viewport", () => {
  assert.deepEqual(scrollbarThumb(10, 10, 0), { visible: false, top: 0, size: 0 });
  assert.deepEqual(scrollbarThumb(3, 10, 0), { visible: false, top: 0, size: 0 });
  assert.deepEqual(scrollbarThumb(0, 10, 0), { visible: false, top: 0, size: 0 });
  assert.deepEqual(scrollbarCells(5, 10, 0, 4), ["blank", "blank", "blank", "blank"]);
});

test("scrollbarThumb sits at the bottom when pinned to the latest message", () => {
  // offset 0 = bottom
  const thumb = scrollbarThumb(100, 20, 0);
  assert.equal(thumb.visible, true);
  assert.equal(thumb.size, 4);
  assert.equal(thumb.top + thumb.size, 20);
});

test("scrollbarThumb sits at the top when scrolled to the oldest message", () => {
  const thumb = scrollbarThumb(100, 20, 80);
  assert.equal(thumb.visible, true);
  assert.equal(thumb.top, 0);
  assert.equal(thumb.size, 4);
  // offsets past the top clamp to the top
  assert.deepEqual(scrollbarThumb(100, 20, 999), thumb);
});

test("scrollbarThumb moves proportionally between top and bottom", () => {
  const mid = scrollbarThumb(100, 20, 40);
  assert.equal(mid.visible, true);
  assert.equal(mid.size, 4);
  assert.equal(mid.top, 8);
  const top = scrollbarThumb(100, 20, 80);
  const bottom = scrollbarThumb(100, 20, 0);
  assert.ok(top.top < mid.top && mid.top < bottom.top);
  // scrolling up (larger offset) never moves the thumb down
  let prev = bottom.top;
  for (let offset = 1; offset <= 80; offset++) {
    const t = scrollbarThumb(100, 20, offset).top;
    assert.ok(t <= prev, "thumb moved down while scrolling up at offset " + offset);
    prev = t;
  }
});

test("scrollbarThumb keeps at least one row on a very long history", () => {
  const bottom = scrollbarThumb(100000, 20, 0);
  assert.equal(bottom.visible, true);
  assert.equal(bottom.size, 1);
  assert.equal(bottom.top, 19);
  const top = scrollbarThumb(100000, 20, 99980);
  assert.equal(top.size, 1);
  assert.equal(top.top, 0);
  const cells = scrollbarCells(100000, 20, 0, 21);
  assert.equal(cells.length, 21);
  assert.equal(cells.filter((c) => c === "thumb").length >= 1, true);
  assert.equal(cells[cells.length - 1], "thumb");
  assert.equal(cells[0], "track");
});
