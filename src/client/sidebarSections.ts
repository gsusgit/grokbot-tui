import { randomUUID } from "node:crypto";
import { DEFAULT_BACKEND_CLIENT_VERSION } from "./backendSend.js";
import type { CursorAccount, SidebarSection } from "./types.js";

export const SIDEBAR_SECTIONS_URL =
  "https://api2.cursor.sh/aiserver.v1.GrokBotService/GetGrokBotUserRuntimeSettings";

function isRecord(value: unknown): value is Record<string, unknown> {
  return value != null && typeof value === "object" && !Array.isArray(value);
}

/** Keep only the fields needed to group the lobby, both from the API and from disk. */
export function parseSidebarSections(value: unknown): SidebarSection[] {
  if (!Array.isArray(value)) return [];
  const sections: SidebarSection[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (!isRecord(entry) || typeof entry.id !== "string" || !entry.id.trim()) continue;
    const id = entry.id.trim();
    if (seen.has(id)) continue;
    const name =
      typeof entry.name === "string"
        ? entry.name.replace(/[\u0000-\u001f\u007f-\u009f]/g, " ").trim()
        : "";
    if (!name && id !== "__agents__") continue;
    seen.add(id);
    sections.push({
      id,
      name: name || "Bots",
      // The backend omits empty arrays.
      agentIds: Array.isArray(entry.agentIds)
        ? [...new Set(entry.agentIds.filter((id): id is string => typeof id === "string" && id.trim() !== "").map((id) => id.trim()))]
        : [],
    });
  }
  return sections;
}

/** Read sidebar sections with the saved desktop login. Any failure means the standard lobby. */
export async function fetchSidebarSections(input: {
  account: CursorAccount | null;
  clientVersion?: string;
  fetch?: typeof fetch;
  signal?: AbortSignal;
}): Promise<SidebarSection[]> {
  const { account } = input;
  if (!account) return [];
  try {
    const response = await (input.fetch ?? globalThis.fetch)(SIDEBAR_SECTIONS_URL, {
      method: "POST",
      redirect: "error",
      headers: {
        "content-type": "application/json",
        "connect-protocol-version": "1",
        authorization: `Bearer ${account.token}`,
        "x-cursor-client-type": "sand",
        "x-cursor-client-version": input.clientVersion?.trim() || DEFAULT_BACKEND_CLIENT_VERSION,
        "x-sand-box-namespace": "prod",
        "x-request-id": randomUUID(),
        ...(account.teamId ? { "x-cursor-team-id": account.teamId } : {}),
      },
      body: "{}",
      ...(input.signal ? { signal: input.signal } : {}),
    });
    if (!response.ok) return [];
    const body: unknown = await response.json();
    if (!isRecord(body) || !isRecord(body.settings)) return [];
    const sidebar = body.settings.sidebarSections;
    return isRecord(sidebar) ? parseSidebarSections(sidebar.sections) : [];
  } catch {
    // Optional lobby metadata. Never surface response bodies, which may contain settings.
    return [];
  }
}

/** Bound the whole operation, including reading the saved login. */
export async function loadSidebarSections(input: {
  loadAccount: () => Promise<CursorAccount | null>;
  clientVersion?: () => string | undefined;
  fetch?: typeof fetch;
  timeoutMs?: number;
}): Promise<SidebarSection[]> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<SidebarSection[]>((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve([]);
    }, input.timeoutMs ?? 5000);
  });
  const work = (async () => {
    try {
      const account = await input.loadAccount();
      if (!account || controller.signal.aborted) return [];
      const version = input.clientVersion?.();
      return await fetchSidebarSections({
        account,
        ...(version ? { clientVersion: version } : {}),
        ...(input.fetch ? { fetch: input.fetch } : {}),
        signal: controller.signal,
      });
    } catch {
      return [];
    }
  })();
  try {
    return await Promise.race([work, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
