// Works out which Claude Code session a hook event belongs to, and where that session runs:
// a terminal tab (found by its TTY) or Claude Desktop (found by its local_ session ID).
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { EVENT_STATES } from "./events.mjs";
import { readLinuxOwner } from "./linux-processes.mjs";
import { detectLinuxTerminal } from "./linux-terminals.mjs";
import { detectTmux } from "./tmux.mjs";

const run = promisify(execFile);
// macOS names pseudo-terminals ttys007, Linux names them pts/7.
export const TTY = /^(?:ttys[0-9]+|pts\/[0-9]+)$/;
export const SESSION_ID = /^[\w-]{1,128}$/;
// Claude Desktop names each Code session local_<uuid> and passes it to hooks as CLAUDE_CODE_HOST_SESSION_ID.
const DESKTOP_ID = /^local_[A-Za-z0-9-]{1,64}$/;
const TERMINALS = new Map([
  ["Apple_Terminal", "terminal"],
  ["iTerm.app", "iterm2"],
  ["ghostty", "ghostty"],
]);
export const APPS = { terminal: "Terminal", iterm2: "iTerm2", ghostty: "Ghostty", desktop: "Claude Desktop" };
// Linux: the session's terminal window can be raised, but not a tab inside it (sessions/windows.mjs).
export const WINDOW = "window";
// A pane in tmux (tmux.mjs).
export const TMUX = "tmux";

// Parses `ps -o tty=,lstart=`. Claude Desktop runs each session's process without a TTY, so tty is null then.
export function parseOwner(pid, stdout) {
  const [tty, ...started] = stdout.trim().split(/\s+/);
  if (started.length !== 5) return null;
  let ownTty = null;
  if (TTY.test(tty)) ownTty = tty;
  return { pid, tty: ownTty, started: started.join(" ") };
}

// The process that owns a session: its pid, TTY and start time. The start time tells a reused pid apart.
// Linux reads /proc instead of running ps.
export async function readOwner(pid, platform = process.platform) {
  if (!Number.isSafeInteger(pid) || pid < 2) return null;
  if (platform === "linux") return readLinuxOwner(pid);
  try {
    const { stdout } = await run("/bin/ps", ["-p", String(pid), "-o", "tty=,lstart="], {
      env: { ...process.env, LC_ALL: "C" },
      timeout: 400,
    });
    return parseOwner(pid, stdout);
  } catch {
    // The session may have exited before the hook ran.
    return null;
  }
}

export function sameOwner(a, b) {
  return a?.pid === b.pid && a.tty === b.tty && a.started === b.started;
}

export function isRunning(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM means the process exists but belongs to someone else.
    return error.code !== "ESRCH";
  }
}

export function isDesktop(env = process.env) {
  return env.CLAUDE_CODE_ENTRYPOINT === "claude-desktop";
}

export function isDesktopId(value) {
  return typeof value === "string" && DESKTOP_ID.test(value);
}

// Inside tmux or screen the TTY belongs to the multiplexer, not to a tab, so the session shows lights only,
// except in tmux on Linux, where the session's pane is selected (tmux.mjs).
// On Linux, kitty, WezTerm, Konsole and Ghostty select the session's tab (linux-terminals.mjs) and keep
// where it is in target; in other terminals the window is raised when the desktop allows it (host.windows).
function terminalApp(env, host) {
  if (env.STY) return { app: null };
  const tmux = detectTmux(env, host.platform);
  if (tmux) return { app: TMUX, target: tmux };
  if (env.TMUX) return { app: null };
  if (host.platform === "linux") {
    const terminal = detectLinuxTerminal(env);
    if (terminal) return terminal;
    if (host.windows) return { app: WINDOW };
    return { app: null };
  }
  return { app: TERMINALS.get(env.TERM_PROGRAM) ?? null };
}

// Events the plugin ignores: cloud sessions, subagents, and background jobs.
function isIgnored(raw, env) {
  if (env.CLAUDE_CODE_REMOTE === "true") return true;
  if (raw?.agent_id) return true;
  // Background sessions have a TTY but no terminal tab. Claude Code removes CLAUDE_CODE_SESSION_KIND
  // from the hook environment, so the job directory identifies them instead.
  return Boolean(env.CLAUDE_JOB_DIR);
}

// Turns a hook's stdin JSON into the event the helper receives, or null when the event isn't tracked.
//   { id, event, at, owner, cwd, app, desktopId?, target? }
// app is "terminal", "iterm2", "ghostty", "desktop", or null for a session that shows lights only.
// On Linux it can also be "kitty", "wezterm", "konsole", "ghostty-gtk" or "tmux", with target, or "window".
// host.windows says whether the session's desktop can raise windows (Linux only).
export function hookEvent(raw, owner, env = process.env, at = Date.now(), host = { platform: process.platform, windows: false }) {
  if (!owner || isIgnored(raw, env)) return null;
  const { session_id: id, hook_event_name: event } = raw ?? {};
  if (typeof id !== "string" || !SESSION_ID.test(id)) return null;
  if (!EVENT_STATES.has(event)) return null;
  if (event === "PreToolUse" && raw.tool_name !== "AskUserQuestion") return null;
  let cwd = null;
  if (typeof raw.cwd === "string" && raw.cwd.startsWith("/")) cwd = raw.cwd;

  if (isDesktop(env)) {
    const desktopId = env.CLAUDE_CODE_HOST_SESSION_ID;
    if (!isDesktopId(desktopId)) return null;
    return { id, event, at, owner, cwd, app: "desktop", desktopId };
  }
  // A process without a TTY outside Claude Desktop, such as claude -p in a script, has no tab to show.
  if (!owner.tty && event !== "SessionEnd") return null;
  const { app, target } = terminalApp(env, host);
  if (target) return { id, event, at, owner, cwd, app, target };
  return { id, event, at, owner, cwd, app };
}
