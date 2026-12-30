import { Box, Text, useApp, useInput, useWindowSize } from "ink";
import type { ReactNode } from "react";
import { useState } from "react";
import type { Agent, SidebarSection } from "../client/types.js";
import { isCtrlKey } from "./keys.js";
import { EXIT_CONFIRM_HINT } from "./exitConfirm.js";
import { useExitConfirm } from "./useExitConfirm.js";
import { agentLabel } from "./layout.js";
import { pickerItems, pickerRows, visiblePickerRows } from "./roster.js";
import { loadUserBlockTheme } from "./theme.js";
import {
  COMPACT_BADGE,
  EMBLEM,
  displayWidth,
  fitText,
  frameBottom,
  frameTop,
  headingCounts,
  lobbyMetrics,
  lobbySummary,
  padEnd,
  pickerWindowStart,
  rowStatus,
  scrollLabel,
  sectionRule,
  summaryText,
} from "./lobby.js";

type Props = {
  agents: Agent[];
  sections?: SidebarSection[];
  refreshing?: boolean;
  onSelect: (agent: Agent) => void;
  onRefresh: () => void;
};

function FrameTop({ width, title, right }: { width: number; title: string; right: string }) {
  const line = frameTop(width, title, right);
  const before = "╭─ ";
  const after = line.slice(before.length + title.length);
  return (
    <Text wrap="truncate-end">
      <Text color="gray">{before}</Text>
      <Text bold color={ACCENT}>
        {title}
      </Text>
      <Text color="gray">{after}</Text>
    </Text>
  );
}

const NO_SECTIONS: SidebarSection[] = [];
const HIDDEN_TITLE = "Hidden Bots";
const ACCENT = "cyan";

function statusColor(tone: "needs" | "working" | "unread"): string {
  if (tone === "needs") return "yellow";
  if (tone === "working") return ACCENT;
  return "magenta";
}

export function Picker({ agents, sections = NO_SECTIONS, refreshing = false, onSelect, onRefresh }: Props) {
  const { exit } = useApp();
  const exitConfirm = useExitConfirm(exit);
  const { columns, rows } = useWindowSize();
  const [selection, setSelection] = useState<{ index: number; id?: string }>({ index: 0 });
  const metrics = lobbyMetrics(columns, rows);
  const { width, height, inner } = metrics;
  const allRows = pickerRows(agents, sections);
  const items = pickerItems(agents, sections);
  // Keep the same conversation selected if a refresh changes the grouping.
  const retained = selection.id === undefined ? -1 : items.findIndex((agent) => agent.id === selection.id);
  const selectedIndex =
    retained >= 0 ? retained : items.length === 0 ? 0 : Math.min(selection.index, items.length - 1);

  const move = (direction: -1 | 1): void => {
    setSelection((current) => {
      const previous = current.id === undefined ? -1 : items.findIndex((agent) => agent.id === current.id);
      const at = previous >= 0 ? previous : Math.min(current.index, items.length - 1);
      const next = (at + direction + items.length) % items.length;
      return { index: next, id: items[next]!.id };
    });
  };

  useInput((input, key) => {
    if (isCtrlKey(input, key, "c")) {
      exitConfirm.arm();
      return;
    }
    exitConfirm.disarm();
    if (input === "q" || key.escape) {
      exit();
      return;
    }
    if (input === "r") {
      onRefresh();
      return;
    }
    if (items.length === 0) return;
    if (key.upArrow || input === "k" || isCtrlKey(input, key, "p")) {
      move(-1);
      return;
    }
    if (key.downArrow || input === "j" || isCtrlKey(input, key, "n")) {
      move(1);
      return;
    }
    if (key.return || input === "\r" || input === "\n") {
      const agent = items[selectedIndex];
      if (agent) onSelect(agent);
    }
  });

  const selected = items[selectedIndex];
  const visible = visiblePickerRows(allRows, selected?.id, metrics.innerList);
  const start = pickerWindowStart(allRows, selected?.id, metrics.innerList);
  const above = start > 0;
  const below = start + visible.length < allRows.length;
  const counts = headingCounts(allRows);
  const summary = summaryText(lobbySummary(agents), refreshing);
  const theme = loadUserBlockTheme();
  const selectionBg = theme.background;

  // Which section each visible row belongs to, so hidden rows can be muted.
  const hiddenRows = new Set<string>();
  {
    let hidden = false;
    for (const row of allRows) {
      if (row.kind === "heading") hidden = row.title === HIDDEN_TITLE;
      if (row.kind === "item" && hidden) hiddenRows.add(row.agent.id);
    }
  }

  const side = <Text color="gray">│</Text>;
  const pad = " ";

  const bodyRows: ReactNode[] = [];
  if (items.length === 0) {
    bodyRows.push(
      <Box key="empty">
        {side}
        <Text color="yellow">{pad + fitText("No bots or channels on this host. Create one in the Grok Bot app, then press r.", inner) + pad}</Text>
        {side}
      </Box>,
    );
  }
  visible.forEach((row, i) => {
    const key = `${start + i}`;
    if (row.kind === "spacer") {
      bodyRows.push(
        <Box key={`s-${key}`}>
          {side}
          <Text>{" ".repeat(inner + 2)}</Text>
          {side}
        </Box>,
      );
      return;
    }
    if (row.kind === "heading") {
      const hidden = row.title === HIDDEN_TITLE;
      const text = sectionRule(row.title, counts.get(start + i) ?? 0, inner);
      bodyRows.push(
        <Box key={`h-${key}`}>
          {side}
          <Text> </Text>
          <Text color={hidden ? "gray" : ACCENT} dimColor={hidden} bold={!hidden} wrap="truncate-end">
            {padEnd(text, inner)}
          </Text>
          <Text> </Text>
          {side}
        </Box>,
      );
      return;
    }
    const isSelected = row.agent.id === selected?.id;
    const hidden = hiddenRows.has(row.agent.id);
    const status = rowStatus(row.agent);
    const icon = row.agent.isGroup ? "#" : hidden ? "◌" : "●";
    const prefix = isSelected ? "▸ " : "  ";
    const label = agentLabel(row.agent, agents);
    const statusText = status?.text ?? "";
    // prefix(2) + icon(1) + space(1) + name + gap(>=2) + status
    const nameRoom = Math.max(1, inner - 4 - (statusText ? displayWidth(statusText) + 2 : 0));
    const name = fitText(label, nameRoom);
    const gap = Math.max(0, inner - 4 - displayWidth(name) - displayWidth(statusText));
    const bg = isSelected ? selectionBg : undefined;
    bodyRows.push(
      <Box key={row.agent.id}>
        {side}
        <Text> </Text>
        <Text backgroundColor={bg}>
          <Text color={isSelected ? ACCENT : undefined} bold={isSelected}>
            {prefix}
          </Text>
          <Text color={row.agent.isGroup ? "magenta" : hidden ? "gray" : isSelected ? ACCENT : undefined} dimColor={hidden && !isSelected}>
            {icon}
          </Text>
          <Text> </Text>
          <Text bold={isSelected} dimColor={hidden && !isSelected}>
            {name}
          </Text>
          <Text>{" ".repeat(gap)}</Text>
          {status ? (
            <Text color={statusColor(status.tone)} dimColor={hidden && !isSelected}>
              {statusText}
            </Text>
          ) : null}
        </Text>
        <Text> </Text>
        {side}
      </Box>,
    );
  });

  const filler = Math.max(0, metrics.innerList - bodyRows.length);
  for (let i = 0; i < filler; i++) {
    bodyRows.push(
      <Box key={`fill-${i}`}>
        {side}
        <Text>{" ".repeat(inner + 2)}</Text>
        {side}
      </Box>,
    );
  }

  const right = scrollLabel(selectedIndex + 1, items.length, above, below);
  const textWidth = Math.max(1, width - 4 - (metrics.compact ? 0 : EMBLEM[0]!.length + 3));

  return (
    <Box flexDirection="column" width={width} height={height} overflow="hidden">
      {metrics.compact ? (
        <Box borderStyle="round" borderColor="gray" paddingX={1} height={metrics.headerHeight} overflow="hidden">
          <Text wrap="truncate-end">
            <Text color={ACCENT}>{COMPACT_BADGE} </Text>
            <Text bold color={ACCENT}>
              Grok Bot
            </Text>
            <Text dimColor>{"  " + fitText(summary, Math.max(0, width - 4 - 12))}</Text>
          </Text>
        </Box>
      ) : (
        <Box borderStyle="round" borderColor="gray" paddingX={1} height={metrics.headerHeight} overflow="hidden">
          <Box flexDirection="column" width={EMBLEM[0]!.length} marginRight={3}>
            {EMBLEM.map((line, i) => (
              <Text key={i} color={ACCENT}>
                {line}
              </Text>
            ))}
          </Box>
          <Box flexDirection="column" width={textWidth}>
            <Text> </Text>
            <Text bold color={ACCENT} wrap="truncate-end">
              Grok Bot
            </Text>
            <Text dimColor wrap="truncate-end">
              {fitText(summary, textWidth)}
            </Text>
            <Text dimColor wrap="truncate-end">
              terminal client
            </Text>
          </Box>
        </Box>
      )}
      <Box flexDirection="column" height={metrics.listHeight} overflow="hidden">
        <FrameTop width={width} title="Pick a bot" right={right} />
        {bodyRows}
        <Text color="gray">{frameBottom(width)}</Text>
      </Box>
      <Box paddingX={1} height={metrics.footerHeight} overflow="hidden">
        {exitConfirm.armed ? (
          <Text color="red" bold wrap="truncate-end">
            {EXIT_CONFIRM_HINT}
          </Text>
        ) : refreshing ? (
          <Text dimColor wrap="truncate-end">
            Refreshing roster…
          </Text>
        ) : (
          <Text dimColor wrap="truncate-end">
            {width < 46 ? "↑↓ move · enter · r refresh · q quit" : width < 60 ? "↑↓ move · enter open · r refresh · q quit" : "↑↓ move   ·   enter open   ·   r refresh   ·   q quit"}
          </Text>
        )}
      </Box>
    </Box>
  );
}
