import assert from "node:assert/strict";
import { test } from "node:test";
import { parseInline, renderMarkdown } from "../src/tui/markdown.ts";
import { turnsToRows, wrapText } from "../src/tui/layout.ts";

const texts = (src: string, width: number) => renderMarkdown(src, width).map((l) => l.text);
const styled = (src: string) =>
  parseInline(src).map((s) => ({
    text: s.text,
    ...(s.bold ? { bold: true } : {}),
    ...(s.italic ? { italic: true } : {}),
    ...(s.strike ? { strike: true } : {}),
    ...(s.color ? { color: s.color } : {}),
  }));

test("plain text renders exactly like wrapText at any width", () => {
  const samples = [
    "hello world",
    "a  b   c",
    "  leading",
    "trailing  ",
    "",
    "x".repeat(50),
    "one two three four five six",
    "multi\n\nlines\n",
    "path /usr/bin/foo --flag=1",
    "snake_case and 2 * 3 * 4",
    "#hashtag",
    "[not a link] and `unclosed",
  ];
  for (const s of samples) {
    for (const w of [1, 3, 5, 8, 12, 20, 40]) {
      assert.deepEqual(texts(s, w), wrapText(s, w), `${JSON.stringify(s)} @ ${w}`);
    }
  }
});

test("inline bold, italic, strikethrough and code drop their markers", () => {
  assert.deepEqual(styled("a **b** c"), [{ text: "a " }, { text: "b", bold: true }, { text: " c" }]);
  assert.deepEqual(styled("__b__"), [{ text: "b", bold: true }]);
  assert.deepEqual(styled("*i* and _j_"), [
    { text: "i", italic: true },
    { text: " and " },
    { text: "j", italic: true },
  ]);
  assert.deepEqual(styled("~~gone~~"), [{ text: "gone", strike: true }]);
  assert.deepEqual(styled("use `npm test` now"), [
    { text: "use " },
    { text: "npm test", color: "yellow" },
    { text: " now" },
  ]);
  assert.deepEqual(styled("***both***"), [{ text: "both", bold: true, italic: true }]);
  assert.deepEqual(styled("**bold *and italic* end**"), [
    { text: "bold ", bold: true },
    { text: "and italic", bold: true, italic: true },
    { text: " end", bold: true },
  ]);
});

test("underscores inside words and spaced asterisks stay literal", () => {
  assert.deepEqual(styled("snake_case_name"), [{ text: "snake_case_name" }]);
  assert.deepEqual(styled("2 * 3 * 4"), [{ text: "2 * 3 * 4" }]);
  assert.deepEqual(styled("\\*not italic\\*"), [{ text: "*not italic*" }]);
  assert.deepEqual(styled("`a*b*c`"), [{ text: "a*b*c", color: "yellow" }]);
});

test("links show the label underlined in link color, without the URL", () => {
  const spans = parseInline("see [docs](https://example.com/x)!");
  assert.equal(spans.map((s) => s.text).join(""), "see docs!");
  const link = spans.find((s) => s.text === "docs");
  assert.ok(link);
  assert.equal(link.underline, true);
  assert.equal(link.color, "blue");
  assert.equal(parseInline("[a](b \"title\")")[0]?.text, "a");
  assert.equal(parseInline("<https://x.y>")[0]?.text, "https://x.y");
});

test("inline styles survive wrapping", () => {
  const lines = renderMarkdown("start **bold words that wrap across lines** end", 14);
  assert.ok(lines.length > 1);
  for (const line of lines) {
    assert.equal(line.text, line.spans.map((s) => s.text).join(""));
    assert.ok(line.text.length <= 14);
  }
  const boldText = lines.flatMap((l) => l.spans).filter((s) => s.bold).map((s) => s.text).join(" ");
  assert.match(boldText, /bold/);
  assert.match(boldText, /lines/);
  assert.equal(lines.map((l) => l.text).join(" ").includes("**"), false);
});

test("headings drop hashes and are bold with accent color", () => {
  const [h1] = renderMarkdown("# Title one", 40);
  assert.equal(h1?.text, "Title one");
  assert.equal(h1?.spans[0]?.bold, true);
  assert.equal(h1?.spans[0]?.color, "magenta");
  const [h2] = renderMarkdown("## Section ##", 40);
  assert.equal(h2?.text, "Section");
  assert.equal(h2?.spans[0]?.bold, true);
  assert.deepEqual(texts("#hashtag", 40), ["#hashtag"]);
});

test("fenced code blocks get a language header, a bar, and keep indentation", () => {
  const lines = texts("```ts\nconst x = 1;\n    indented();\n\n```", 40);
  assert.deepEqual(lines, ["╭─ ts", "│ const x = 1;", "│     indented();", "│ ", "╰─"]);
  const styledLines = renderMarkdown("```bash\nls\n```", 40);
  assert.equal(styledLines[0]?.spans[0]?.dim, true);
});

test("long code lines hard-wrap without losing leading spaces", () => {
  const lines = texts("```\n    abcdefghijklmnop\n```", 10);
  assert.deepEqual(lines, ["╭─", "│     abcd", "│ efghijkl", "│ mnop", "╰─"]);
  for (const l of lines) assert.ok(l.length <= 10);
});

test("unclosed fence renders the rest as code", () => {
  assert.deepEqual(texts("```js\nlet a = 1;", 40), ["╭─ js", "│ let a = 1;", "╰─"]);
});

test("lists use clean bullets and hanging indent", () => {
  assert.deepEqual(texts("- one\n* two\n+ three", 40), ["• one", "• two", "• three"]);
  assert.deepEqual(texts("1. first\n2) second", 40), ["1. first", "2) second"]);
  assert.deepEqual(texts("- item one that is quite long and should wrap", 20), [
    "• item one that is",
    "  quite long and",
    "  should wrap",
  ]);
  assert.deepEqual(texts("  - nested", 40), ["  • nested"]);
  assert.deepEqual(texts("- [ ] todo\n- [x] done", 40), ["• ☐ todo", "• ☑ done"]);
});

test("quotes get a side bar and italic dim text", () => {
  const lines = renderMarkdown("> quoted text that is italic", 16);
  assert.deepEqual(lines.map((l) => l.text), ["│ quoted text", "│ that is italic"]);
  const body = lines[0]!.spans.find((s) => s.text.includes("quoted"));
  assert.equal(body?.italic, true);
  assert.equal(body?.dim, true);
});

test("horizontal rules span the width", () => {
  assert.deepEqual(texts("---", 12), ["─".repeat(12)]);
  assert.deepEqual(texts("***", 8), ["─".repeat(8)]);
  assert.deepEqual(texts("___", 8), ["─".repeat(8)]);
});

test("tables align columns with thin separators and bold header", () => {
  const lines = renderMarkdown("| Name | Age | City |\n| --- | ---: | :---: |\n| Ada | 36 | London |\n| **Bob** | 7 | NY |", 60);
  assert.deepEqual(lines.map((l) => l.text), [
    "Name │ Age │  City",
    "─────┼─────┼───────",
    "Ada  │  36 │ London",
    "Bob  │   7 │   NY",
  ]);
  assert.equal(lines[0]?.spans[0]?.bold, true);
  assert.equal(lines[3]?.spans.some((s) => s.text === "Bob" && s.bold), true);
});

test("tables degrade to stacked records when the terminal is narrow", () => {
  const lines = texts("| Name | Age | City |\n| --- | --- | --- |\n| Ada | 36 | London |", 10);
  assert.deepEqual(lines, ["Name: Ada", "Age: 36", "City:", "  London"]);
  for (const l of lines) assert.ok(l.length <= 10);
});

test("wide tables shrink and wrap cells within the width", () => {
  const src =
    "| Column one | Column two |\n| --- | --- |\n| a very long cell value here | another long cell value |";
  for (const w of [16, 24, 32]) {
    for (const l of texts(src, w)) assert.ok(l.length <= w, `${l} > ${w}`);
  }
});

test("every rendered row fits the width", () => {
  const md = "# Heading\n\npara **bold** text [x](y)\n\n- list item long enough to wrap\n\n> quote\n\n```\ncode\n```\n\n| a | b |\n| - | - |\n| 1 | 2 |";
  for (const w of [6, 10, 18, 30, 80]) {
    for (const l of texts(md, w)) assert.ok(l.length <= w, `${JSON.stringify(l)} > ${w}`);
  }
});

test("transcript rows carry spans only when a message has Markdown", () => {
  const plain = turnsToRows([{ id: "1", role: "assistant", speaker: "Dev", text: "hello there" }], 40, "Dev");
  assert.equal(plain.find((r) => r.kind === "body")?.spans, undefined);

  const md = turnsToRows([{ id: "2", role: "assistant", speaker: "Dev", text: "hello **there**" }], 40, "Dev");
  const body = md.find((r) => r.kind === "body");
  assert.equal(body?.text, "hello there");
  assert.ok(body?.spans?.some((s) => s.text === "there" && s.bold));
});

test("right-aligned user Markdown keeps spans aligned with padded text", () => {
  const rows = turnsToRows([{ id: "1", role: "user", speaker: "you", text: "my **bold** text" }], 40, "Dev");
  const body = rows.find((r) => r.kind === "body");
  assert.ok(body);
  assert.equal(body.text.length, 40);
  assert.ok(body.text.endsWith("my bold text"));
  assert.equal(body.spans?.map((s) => s.text).join(""), body.text);
});

test("cards stay verbatim even if they contain Markdown-looking text", () => {
  const rows = turnsToRows(
    [{ id: "1", role: "assistant", speaker: "Dev", text: "1. **Alpha**\n2. `Beta`", card: true } as never],
    60,
    "Dev",
  );
  const shown = rows.map((r) => r.text).join("\n");
  assert.match(shown, /\*\*Alpha\*\*/);
  assert.match(shown, /`Beta`/);
});
