import type React from "react";
import { Box, Text } from "ink";
import type { Agent } from "../client/types.js";
import { agentLabel } from "./layout.js";
import { displayWidth, fitText, padEnd, rowStatus } from "./lobby.js";
import type { SwitcherEntry } from "./botSwitcher.js";

export type SwitcherTheme = {
  /** Selection highlight (same as the lobby selection). */
  background: string;
  /** Opaque panel fill so the transcript does not show through. */
  panel: string;
  accent: string;
};

function statusColor(tone: "needs" | "working" | "unread", accent: string): string {
  if (tone === "needs") return "yellow";
  if (tone === "working") return accent;
  return "magenta";
}

/**
 * Floating "Switch bot" box drawn over the transcript: filter line, then bots in
 * lobby order with the same icons and status colors as the lobby rows.
 * Every row is padded to the full box width and painted, so it hides what is behind.
 */
export function BotSwitcher({
  entries,
  allAgents,
  query,
  selected,
  windowStart,
  listRows,
  width,
  currentId,
  theme,
}: {
  entries: readonly SwitcherEntry[];
  allAgents: readonly Agent[];
  query: string;
  selected: number;
  windowStart: number;
  listRows: number;
  width: number;
  currentId: string;
  theme: SwitcherTheme;
}) {
  const inner = Math.max(4, width - 4);
  const visible = entries.slice(windowStart, windowStart + listRows);
  const above = windowStart > 0;
  const below = windowStart + visible.length < entries.length;
  const border = theme.accent;
  const panel = theme.panel;

  const frame = (text: string, tail: string, left: string, right: string) => {
    const label = text ? "─ " + text + " " : "";
    const end = tail ? " " + tail + " " : "";
    const fill = Math.max(0, width - 2 - displayWidth(label) - displayWidth(end));
    return (
      <Text wrap="truncate" backgroundColor={panel}>
        <Text color={border} backgroundColor={panel}>
          {left + (text ? "─ " : "")}
        </Text>
        {text ? (
          <Text color={border} bold backgroundColor={panel}>
            {text}
          </Text>
        ) : null}
        <Text color={border} backgroundColor={panel}>
          {(text ? " " : "") + "─".repeat(fill) + end + right}
        </Text>
      </Text>
    );
  };

  const side = (
    <Text color={border} backgroundColor={panel}>
      │
    </Text>
  );

  const bodyRow = (content: React.ReactNode, key: string) => (
    <Box key={key}>
      {side}
      <Text backgroundColor={panel}> </Text>
      {content}
      <Text backgroundColor={panel}> </Text>
      {side}
    </Box>
  );

  const rows: React.ReactNode[] = [];
  for (let i = 0; i < listRows; i++) {
    const entry = visible[i];
    const index = windowStart + i;
    if (!entry) {
      rows.push(
        bodyRow(
          <Text dimColor backgroundColor={panel}>
            {padEnd(i === 0 && entries.length === 0 ? "No bots match" : "", inner)}
          </Text>,
          "empty-" + i,
        ),
      );
      continue;
    }
    const { agent, hidden } = entry;
    const isSelected = index === selected;
    const isCurrent = agent.id === currentId;
    const status = rowStatus(agent);
    const icon = agent.isGroup ? "#" : hidden ? "◌" : "●";
    const prefix = isSelected ? "▸ " : "  ";
    const currentTag = isCurrent ? "current" : "";
    const statusText = status?.text ?? "";
    const right = [currentTag, statusText].filter(Boolean).join(" · ");
    const nameRoom = Math.max(1, inner - 4 - (right ? displayWidth(right) + 2 : 0));
    const name = fitText(agentLabel(agent, [...allAgents]), nameRoom);
    const gap = Math.max(0, inner - 4 - displayWidth(name) - displayWidth(right));
    const bg = isSelected ? theme.background : panel;
    const dim = hidden && !isSelected;
    rows.push(
      bodyRow(
        <Text backgroundColor={bg}>
          <Text color={isSelected ? border : undefined} bold={isSelected} backgroundColor={bg}>
            {prefix}
          </Text>
          <Text
            color={agent.isGroup ? "magenta" : hidden ? "gray" : isSelected ? border : undefined}
            dimColor={dim}
            backgroundColor={bg}
          >
            {icon}
          </Text>
          <Text backgroundColor={bg}> </Text>
          <Text bold={isSelected} dimColor={dim} backgroundColor={bg}>
            {name}
          </Text>
          <Text backgroundColor={bg}>{" ".repeat(gap)}</Text>
          {currentTag ? (
            <Text dimColor backgroundColor={bg}>
              {currentTag}
            </Text>
          ) : null}
          {currentTag && statusText ? (
            <Text dimColor backgroundColor={bg}>
              {" · "}
            </Text>
          ) : null}
          {status ? (
            <Text color={statusColor(status.tone, border)} dimColor={dim} backgroundColor={bg}>
              {statusText}
            </Text>
          ) : null}
        </Text>,
        agent.id,
      ),
    );
  }

  const placeholder = "Type to filter…";
  const shownQuery = fitText(query, Math.max(1, inner - 3));
  const used = 2 + displayWidth(shownQuery || placeholder) + 1;
  const hint = width >= 44 ? "↑↓ move · Enter open · Esc close" : "↑↓ · Enter · Esc";
  const tail = entries.length > 0 ? (above || below ? (above ? "↑" : "") + (below ? "↓" : "") : selected + 1 + "/" + entries.length) : "";

  return (
    <Box flexDirection="column" width={width} flexShrink={0}>
      {frame("Switch bot", "", "╭", "╮")}
      {bodyRow(
        <Text wrap="truncate" backgroundColor={panel}>
          <Text color={border} backgroundColor={panel}>
            {"› "}
          </Text>
          {shownQuery ? (
            <Text backgroundColor={panel}>{shownQuery}</Text>
          ) : (
            <Text dimColor backgroundColor={panel}>
              {placeholder}
            </Text>
          )}
          <Text inverse> </Text>
          <Text backgroundColor={panel}>{" ".repeat(Math.max(0, inner - used))}</Text>
        </Text>,
        "filter",
      )}
      {rows}
      {frame(hint, tail, "╰", "╯")}
    </Box>
  );
}
