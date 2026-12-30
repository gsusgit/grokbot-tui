import { Box, Text, useApp, useInput, useWindowSize } from "ink";
import { useState } from "react";
import type { Agent, SidebarSection } from "../client/types.js";
import { isCtrlKey } from "./keys.js";
import { EXIT_CONFIRM_HINT } from "./exitConfirm.js";
import { useExitConfirm } from "./useExitConfirm.js";
import { agentLabel, innerWidth } from "./layout.js";
import { agentBadge, pickerRows, visiblePickerRows } from "./roster.js";

type Props = {
  agents: Agent[];
  sections?: SidebarSection[];
  refreshing?: boolean;
  onSelect: (agent: Agent) => void;
  onRefresh: () => void;
};

function termSize(columns: number, rows: number): { width: number; height: number } {
  return {
    width: Math.max(40, columns || 80),
    height: Math.max(12, rows || 24),
  };
}

const NO_SECTIONS: SidebarSection[] = [];

export function Picker({ agents, sections = NO_SECTIONS, refreshing = false, onSelect, onRefresh }: Props) {
  const { exit } = useApp();
  const exitConfirm = useExitConfirm(exit);
  const { columns, rows } = useWindowSize();
  const [selection, setSelection] = useState<{ index: number; id?: string }>({ index: 0 });
  const { width, height } = termSize(columns, rows);
  const listHeight = Math.max(3, height - 6);
  const innerList = Math.max(1, listHeight - 2);
  const inner = innerWidth(width);
  const allRows = pickerRows(agents, sections);
  const items = allRows.flatMap((row) => (row.kind === "item" ? [row.agent] : []));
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
  const visible = visiblePickerRows(allRows, selected?.id, innerList);

  return (
    <Box flexDirection="column" width={width} height={height} overflow="hidden">
      <Box borderStyle="round" borderColor="cyan" paddingX={1} height={3} overflow="hidden">
        <Text bold color="cyan">
          Pick a bot or channel
        </Text>
      </Box>
      <Box
        flexDirection="column"
        borderStyle="round"
        borderColor="gray"
        paddingX={1}
        height={listHeight}
        overflow="hidden"
      >
        {items.length === 0 ? (
          <Text color="yellow">No bots or channels on this host. Create one in the Grok Bot app, then press r.</Text>
        ) : (
          visible.map((row, i) => {
            if (row.kind === "heading") {
              return (
                <Text key={`h-${i}`} dimColor wrap="truncate-end">
                  {row.title}
                </Text>
              );
            }
            if (row.kind === "spacer") {
              return <Text key={`spacer-${i}`}> </Text>;
            }
            const isSelected = row.agent.id === selected?.id;
            const badge = agentBadge(row.agent);
            const name = agentLabel(row.agent, agents).slice(0, Math.max(1, inner - 2 - badge.length));
            return (
              <Text key={row.agent.id} inverse={isSelected}>
                {isSelected ? "› " : "  "}
                {name}
                {badge ? <Text color="yellow">{badge}</Text> : null}
              </Text>
            );
          })
        )}
      </Box>
      <Box borderStyle="round" borderColor="gray" paddingX={1} height={3} overflow="hidden">
        <Text dimColor>
          {refreshing
            ? "Refreshing roster…"
            : exitConfirm.armed
              ? EXIT_CONFIRM_HINT
              : "↑↓ / j k move  ·  Enter open  ·  r refresh  ·  q quit"}
        </Text>
      </Box>
    </Box>
  );
}
