import { Box, Text, useApp, useInput, useWindowSize } from "ink";
import { useCallback, useEffect, useRef, useState } from "react";
import type { AppConfig } from "../config.js";
import { loadCursorAccount, readInstalledAppVersion } from "../client/cursorAccount.js";
import { openHostClient } from "../client/factory.js";
import {
  applyReadMarks,
  loadReadMarks,
  pruneReadMarks,
  saveReadMarks,
} from "../client/readState.js";
import { readRosterCache, readRosterSectionsCache, writeRosterCache } from "../client/rosterCache.js";
import { HostClientError, type Agent, type HostClient, type HostErrorKind, type SidebarSection } from "../client/types.js";
import { errorMessage } from "../redact.js";
import { Chat } from "./Chat.js";
import { ErrorScreen } from "./ErrorScreen.js";
import { Picker } from "./Picker.js";
import { isCtrlKey } from "./keys.js";
import { useExitConfirm } from "./useExitConfirm.js";
import { EXIT_CONFIRM_HINT } from "./exitConfirm.js";
import { WORDMARK } from "./lobby.js";
import { WORKING_SPINNER_MS, workingSpinnerFrame } from "./presence.js";

type Screen =
  | { name: "boot" }
  | { name: "error"; kind: HostErrorKind; message: string }
  | { name: "picker" }
  | { name: "chat"; agent: Agent };

type Props = {
  config: AppConfig;
  token?: string;
  mock: boolean;
};

/** Lobby key for local read watermarks (per gateway session; "mock" for the mock host). */
export function readStateKey(host: HostClient): string {
  return host.rosterCacheKey ?? host.source;
}

/**
 * Note chats the host itself reports as read (raw roster rows, before the local overlay).
 * The lobby overlay is applied at render time so the chat keeps the raw unread baseline.
 */
export function rosterForLobby(host: HostClient, roster: Agent[]): void {
  const key = readStateKey(host);
  const marks = loadReadMarks(key);
  const pruned = pruneReadMarks(marks, roster);
  if (pruned !== marks) saveReadMarks(key, pruned);
}

/** Lobby rows with unread badges cleared for chats already read in this TUI. */
export function lobbyAgents(host: HostClient, roster: Agent[]): Agent[] {
  return applyReadMarks(roster, loadReadMarks(readStateKey(host)));
}

function pickDefault(agents: Agent[], wanted?: string): Agent | undefined {
  if (!wanted) return undefined;
  const needle = wanted.trim().toLowerCase();
  return agents.find((agent) => agent.id.toLowerCase() === needle || agent.name.toLowerCase() === needle);
}

function openScreenForRoster(
  roster: Agent[],
  defaultAgent: string | undefined,
  setAgents: (agents: Agent[]) => void,
  setScreen: (screen: Screen) => void,
): void {
  setAgents(roster);
  const fallback = pickDefault(roster, defaultAgent);
  if (fallback) {
    setScreen({ name: "chat", agent: fallback });
  } else {
    setScreen({ name: "picker" });
  }
}

function BootScreen({ note }: { note: string }) {
  const { exit } = useApp();
  const exitConfirm = useExitConfirm(exit);
  useInput((input, key) => {
    if (isCtrlKey(input, key, "c")) {
      exitConfirm.arm();
      return;
    }
    exitConfirm.disarm();
  });
  const { columns, rows } = useWindowSize();
  const width = Math.max(40, columns || 80);
  const height = Math.max(12, rows || 24);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setTick((value) => value + 1), WORKING_SPINNER_MS);
    return () => clearInterval(timer);
  }, []);
  // Centered splash: GROK wordmark, then the working spinner with the boot step.
  return (
    <Box flexDirection="column" width={width} height={height} overflowY="hidden">
      <Box flexDirection="column" flexGrow={1} alignItems="center" justifyContent="center" overflowY="hidden">
        {WORDMARK.map((line, i) => (
          <Text key={i} bold>
            {line}
          </Text>
        ))}
        <Text> </Text>
        <Text wrap="truncate">
          <Text color="yellow">{workingSpinnerFrame(tick)} </Text>
          <Text dimColor>{note}</Text>
        </Text>
      </Box>
      {exitConfirm.armed ? (
        <Box paddingX={1} height={1}>
          <Text color="red" bold>
            {EXIT_CONFIRM_HINT}
          </Text>
        </Box>
      ) : null}
    </Box>
  );
}

export function App({ config, token, mock }: Props) {
  const [screen, setScreen] = useState<Screen>({ name: "boot" });
  const [client, setClient] = useState<HostClient | null>(null);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [sections, setSections] = useState<SidebarSection[]>([]);
  const [bootNote, setBootNote] = useState("Connecting to Grok Bot host…");
  const [rosterRefreshing, setRosterRefreshing] = useState(false);
  /** Monotonic generation so overlapping listAgents calls discard stale results. */
  const rosterGenRef = useRef(0);

  const fetchRoster = useCallback(
    async (
      host: HostClient,
      options: { silent: boolean; openScreen: boolean; showRefreshing: boolean },
    ) => {
      const gen = ++rosterGenRef.current;
      if (options.showRefreshing) setRosterRefreshing(true);
      try {
        // Sections are fetched only when the lobby opens or is refreshed, never by chat polling.
        const sectionsPromise = (async (): Promise<SidebarSection[]> => {
          try {
            return host.getSidebarSections ? await host.getSidebarSections() : [];
          } catch {
            return [];
          }
        })();
        const [roster, nextSections] = await Promise.all([host.listAgents(), sectionsPromise]);
        rosterForLobby(host, roster);
        if (gen !== rosterGenRef.current) return;
        if (host.rosterCacheKey) writeRosterCache(host.rosterCacheKey, roster, undefined, nextSections);
        setSections(nextSections);
        if (options.openScreen) {
          openScreenForRoster(roster, config.defaultAgent, setAgents, setScreen);
        } else {
          setAgents(roster);
        }
      } catch (err) {
        if (gen !== rosterGenRef.current) return;
        if (!options.silent) {
          const kind = err instanceof HostClientError ? err.kind : "unknown";
          setScreen({
            name: "error",
            kind,
            message: err instanceof HostClientError ? err.message : errorMessage(err, token),
          });
        }
      } finally {
        if (options.showRefreshing && gen === rosterGenRef.current) {
          setRosterRefreshing(false);
        }
      }
    },
    [config.defaultAgent, token],
  );

  const boot = useCallback(async () => {
    rosterGenRef.current += 1;
    setScreen({ name: "boot" });
    setSections([]);
    setBootNote("Connecting to Grok Bot host…");
    setRosterRefreshing(false);
    try {
      const next = await openHostClient({
        config,
        token,
        mock,
        loadCursorAccount: () => loadCursorAccount(),
        readClientVersion: () => readInstalledAppVersion(),
      });
      setClient(next);
      const wantsDefault = Boolean(config.defaultAgent?.trim());
      const cacheKey = next.rosterCacheKey;
      const cached = !mock && cacheKey ? readRosterCache(cacheKey) : undefined;

      // Warm lobby only: never open chat from cache; default agent waits on the gateway.
      if (!wantsDefault && cached !== undefined) {
        setAgents(cached);
        setSections(cacheKey ? readRosterSectionsCache(cacheKey) : []);
        setScreen({ name: "picker" });
        void fetchRoster(next, { silent: true, openScreen: false, showRefreshing: true });
        return;
      }

      setBootNote("Loading agents…");
      await fetchRoster(next, { silent: false, openScreen: true, showRefreshing: false });
    } catch (err) {
      const kind = err instanceof HostClientError ? err.kind : "unknown";
      setScreen({
        name: "error",
        kind,
        message: err instanceof HostClientError ? err.message : errorMessage(err, token),
      });
    }
  }, [config, fetchRoster, mock, token]);

  useEffect(() => {
    void boot();
  }, [boot]);

  const handleRoster = useCallback(
    (next: Agent[]) => {
      if (client) rosterForLobby(client, next);
      setAgents(next);
    },
    [client],
  );

  const refreshRoster = useCallback(async () => {
    if (!client) {
      await boot();
      return;
    }
    await fetchRoster(client, { silent: false, openScreen: false, showRefreshing: true });
  }, [boot, client, fetchRoster]);

  if (screen.name === "boot") {
    return <BootScreen note={bootNote} />;
  }

  if (screen.name === "error") {
    return <ErrorScreen kind={screen.kind} message={screen.message} onRetry={() => void boot()} />;
  }

  if (!client) {
    return <BootScreen note="Client was not created." />;
  }

  if (screen.name === "picker") {
    return (
      <Picker
        agents={lobbyAgents(client, agents)}
        sections={sections}
        refreshing={rosterRefreshing}
        onSelect={(agent) => setScreen({ name: "chat", agent })}
        onRefresh={() => void refreshRoster()}
      />
    );
  }

  return (
    <Chat
      key={screen.agent.id}
      client={client}
      agent={screen.agent}
      roster={agents}
      sections={sections}
      timeoutMs={config.waitTimeoutMs}
      pollMs={config.pollIntervalMs}
      onRoster={handleRoster}
      onSelectBot={(agent) => setScreen({ name: "chat", agent })}
      onSwitch={() => {
        setScreen({ name: "picker" });
        if (client.getSidebarSections) {
          void fetchRoster(client, { silent: true, openScreen: false, showRefreshing: false });
        }
      }}
    />
  );
}
