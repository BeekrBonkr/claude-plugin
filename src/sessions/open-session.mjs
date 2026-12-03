// What the Agent Keys, the joystick and New Chat do: bring a session forward or open a new one,
// in whichever app the session runs.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { focusDesktopSession, newDesktopSession } from "./desktop.mjs";
import { readOwner, sameOwner, WINDOW } from "./identify.mjs";
import { focusLinuxTerminal, isLinuxTerminal, openLinuxTerminal } from "./linux-terminals.mjs";
import { focusTerminalSession, isTerminalApp, newTerminalSession } from "./terminals.mjs";
import { raiseSessionWindow } from "./windows.mjs";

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

// ownerLookup and execute are replaced in tests.
export async function focusSession(session, ownerLookup = readOwner, execute = run) {
  if (session?.app === "desktop") return focusDesktopSession(session, execute);
  if (session?.app === WINDOW) return raiseSessionWindow(session, ownerLookup, execute);
  if (isLinuxTerminal(session?.app)) return focusLinuxSession(session, ownerLookup, execute);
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
  if (!isTerminalApp(session?.app)) {
    throw new Error("Select an active Claude Code session in Terminal, iTerm2, Ghostty or Claude Desktop first.");
  }
  return newTerminalSession(session, ownerLookup, execute);
}
