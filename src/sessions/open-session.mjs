// What the Agent Keys, the joystick and New Chat do: bring a session forward or open a new one,
// in whichever app the session runs.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { focusDesktopSession, newDesktopSession } from "./desktop.mjs";
import { readOwner, sameOwner, TMUX, WINDOW } from "./identify.mjs";
import { readEnvironment } from "./linux-processes.mjs";
import { detectLinuxTerminal, focusLinuxTerminal, isLinuxTerminal, openLinuxTerminal } from "./linux-terminals.mjs";
import { focusTerminalSession, isTerminalApp, newTerminalSession } from "./terminals.mjs";
import { openTmuxWindow, selectTmuxPane } from "./tmux.mjs";
import { raiseProcessWindow, raiseSessionWindow } from "./windows.mjs";

const run = promisify(execFile);

async function isStillRunning(session, ownerLookup) {
  return sameOwner(await ownerLookup(session.owner.pid), session.owner);
}

// Linux terminals: select the session's tab, then raise the terminal's window, which selecting a tab
// doesn't always do. Raising is best effort: the tab is already selected.
async function focusLinuxSession(session, ownerLookup, execute) {
  if (!await isStillRunning(session, ownerLookup)) throw new Error("That Claude Code session has closed.");
  await focusLinuxTerminal(session, execute);
  await raiseSessionWindow(session, ownerLookup, execute).catch(() => {});
}

// Brings forward the terminal a tmux client runs in. On Linux the client's environment names the
// terminal, so a supported terminal also selects the client's tab, and then the window is raised.
// Both are best effort: the pane is already selected. On macOS the client's TTY is the terminal tab's
// TTY, so focusTerminalSession could select it; that part isn't written yet.
// environmentOf is replaced in tests.
async function focusOuterTerminal(client, execute, platform = process.platform, environmentOf = readEnvironment) {
  if (platform !== "linux") return;
  const environment = await environmentOf(client.pid);
  const terminal = environment && detectLinuxTerminal(environment);
  if (terminal) await focusLinuxTerminal(terminal, execute).catch(() => {});
  await raiseProcessWindow(client.pid, execute).catch(() => {});
}

export async function focusTmuxSession(session, ownerLookup, execute, platform, environmentOf) {
  if (!await isStillRunning(session, ownerLookup)) throw new Error("That Claude Code session has closed.");
  const client = await selectTmuxPane(session.target, execute).catch((error) => {
    if (error.code === "ENOENT") throw new Error("The tmux command was not found.");
    throw error;
  });
  await focusOuterTerminal(client, execute, platform, environmentOf);
}

// ownerLookup and execute are replaced in tests.
export async function focusSession(session, ownerLookup = readOwner, execute = run) {
  if (session?.app === "desktop") return focusDesktopSession(session, execute);
  if (session?.app === WINDOW) return raiseSessionWindow(session, ownerLookup, execute);
  if (isLinuxTerminal(session?.app)) return focusLinuxSession(session, ownerLookup, execute);
  if (session?.app === TMUX) return focusTmuxSession(session, ownerLookup, execute);
  if (!isTerminalApp(session?.app)) {
    throw new Error("This session is outside Terminal, iTerm2, Ghostty and Claude Desktop, or uses a terminal multiplexer.");
  }
  return focusTerminalSession(session, ownerLookup, execute);
}

export async function newSession(session, ownerLookup = readOwner, execute = run) {
  if (session?.app === "desktop") return newDesktopSession(session, execute);
  if (session?.app === WINDOW) {
    throw new Error("New Chat needs a terminal the plugin can open tabs in. Start claude in a new tab yourself.");
  }
  if (isLinuxTerminal(session?.app)) {
    if (!session.cwd || !await isStillRunning(session, ownerLookup)) {
      throw new Error("Select an active Claude Code session first.");
    }
    return openLinuxTerminal(session, execute);
  }
  if (session?.app === TMUX) {
    if (!session.cwd || !await isStillRunning(session, ownerLookup)) {
      throw new Error("Select an active Claude Code session first.");
    }
    return openTmuxWindow(session.target, session.cwd, execute);
  }
  if (!isTerminalApp(session?.app)) {
    throw new Error("Select an active Claude Code session in Terminal, iTerm2, Ghostty or Claude Desktop first.");
  }
  return newTerminalSession(session, ownerLookup, execute);
}
