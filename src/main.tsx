import { render } from "ink";
import { InkPictureProvider } from "ink-picture";
import { loadDotEnvFile, readConfig, readToken } from "./config.js";
import { rewriteKittyCtrlCChunk } from "./tui/keys.js";
import { installStdinRewriter } from "./tui/functionKeys.js";
import { App } from "./tui/App.js";

function printHelp(): void {
  process.stdout.write(
    [
      "grok-tui — unofficial Grok Bot terminal chat",
      "",
      "Usage: npm start -- [options]",
      "",
      "  --mock       In-process mock host (no live Grok Bot)",
      "  --agent NAME Open this agent if it exists (name or id)",
      "  --help       Show this help",
      "",
      "Env: GROKBOT_GATEWAY_URL, GROKBOT_GATEWAY_TOKEN, GROK_TUI_DEFAULT_AGENT, GROK_TUI_MOCK=1",
      "This is not an official API. See README.md.",
      "",
    ].join("\n"),
  );
}

function hasFlag(args: string[], name: string): boolean {
  const i = args.indexOf(name);
  if (i === -1) return false;
  args.splice(i, 1);
  return true;
}

function takeFlag(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  if (i === -1) return undefined;
  const value = args[i + 1];
  args.splice(i, value != null && !value.startsWith("-") ? 2 : 1);
  return value != null && !value.startsWith("-") ? value : undefined;
}

/** Ink's exitOnCtrlC only matches raw \\x03; rewrite Kitty CSI-u Ctrl+C into it. */
function installKittyCtrlCFallback(stdin: NodeJS.ReadStream): void {
  // Also pulls F2 out of the stream (Ink's useInput cannot see function keys).
  installStdinRewriter(stdin, rewriteKittyCtrlCChunk);
}

async function main(argv: string[]): Promise<void> {
  loadDotEnvFile();
  const args = argv.slice(2);
  if (hasFlag(args, "--help") || hasFlag(args, "-h")) {
    printHelp();
    return;
  }

  const mock = hasFlag(args, "--mock");
  const agentFlag = takeFlag(args, "--agent");
  const config = readConfig();
  if (agentFlag) config.defaultAgent = agentFlag;

  const token = readToken();
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    process.stderr.write(
      "grok-tui needs an interactive terminal. Run `npm start` in your own TTY, or `npm start -- --mock` to try the mock host.\n",
    );
    process.exitCode = 1;
    return;
  }
  installKittyCtrlCFallback(process.stdin);
  // tmux with extended-keys on ignores the Kitty keyboard push and only
  // switches a pane to extended keys for xterm modifyOtherKeys. Without this,
  // foot's Shift+Enter is rewritten by tmux to a plain CR.
  const requestExtendedKeys = process.stdout.isTTY;
  if (requestExtendedKeys) process.stdout.write("\x1b[>4;2m");
  const restoreExtendedKeys = () => {
    if (requestExtendedKeys) process.stdout.write("\x1b[>4;0m");
  };
  process.once("exit", restoreExtendedKeys);
  const { waitUntilExit } = render(
    <InkPictureProvider>
      <App config={config} token={token} mock={mock} />
    </InkPictureProvider>,
    {
      alternateScreen: true,
      // Diff changed lines instead of redrawing the entire terminal on every tick.
      incrementalRendering: true,
      // Ctrl+C is handled by the screens: clear the prompt, or press twice to exit.
      exitOnCtrlC: false,
      // Disambiguate only (Shift+Enter). Full CSI-u leaks into the compose box.
      kittyKeyboard: { mode: "enabled", flags: ["disambiguateEscapeCodes"] },
    },
  );
  await waitUntilExit();
  restoreExtendedKeys();
  process.exit(process.exitCode ?? 0);
}

main(process.argv).catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
});
