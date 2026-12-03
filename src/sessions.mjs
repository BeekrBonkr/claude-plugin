import { execFile } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const TTY = /^ttys[0-9]+$/;
// Claude Desktop names each Code session local_<uuid> and passes it to hooks as CLAUDE_CODE_HOST_SESSION_ID.
const DESKTOP_ID = /^local_[A-Za-z0-9-]{1,64}$/;
const DESKTOP_BUNDLE = "com.anthropic.claudefordesktop";
const DESKTOP_SESSIONS = join(homedir(), "Library", "Application Support", "Claude", "claude-code-sessions");
// Archiving writes isArchived about a second after SessionEnd reaches the hook, so the check waits.
const ARCHIVE_DELAY = 2000;
const STATES = new Map([
  ["SessionStart", "idle"],
  ["UserPromptSubmit", "working"],
  ["PermissionRequest", "waiting"],
  ["PreToolUse", "waiting"],
  ["PostToolUse", "working"],
  ["PostToolUseFailure", "working"],
  ["Elicitation", "waiting"],
  ["ElicitationResult", "working"],
  ["Stop", "complete"],
  ["StopFailure", "error"],
  ["SessionEnd", "closed"],
]);
const TERMINALS = new Map([
  ["Apple_Terminal", "terminal"],
  ["iTerm.app", "iterm2"],
  ["ghostty", "ghostty"],
]);
export const APPS = { terminal: "Terminal", iterm2: "iTerm2", ghostty: "Ghostty", desktop: "Claude Desktop" };

// Claude Desktop runs each session's process without a TTY, so the owner keeps tty null.
export function parseOwner(pid, stdout) {
  const [tty, ...started] = stdout.trim().split(/\s+/);
  if (started.length !== 5) return null;
  return { pid, tty: TTY.test(tty) ? tty : null, started: started.join(" ") };
}

export async function readOwner(pid) {
  if (!Number.isSafeInteger(pid) || pid < 2) return null;
  try {
    const { stdout } = await run("/bin/ps", ["-p", String(pid), "-o", "tty=,lstart="], {
      env: { ...process.env, LC_ALL: "C" },
      timeout: 400,
    });
    return parseOwner(pid, stdout);
  } catch { /* The session may have exited before the hook ran. */ }
  return null;
}

export function isDesktop(env = process.env) {
  return env.CLAUDE_CODE_ENTRYPOINT === "claude-desktop";
}

function isDesktopId(value) {
  return typeof value === "string" && DESKTOP_ID.test(value);
}

// Inside tmux or screen the TTY belongs to the multiplexer, not to a tab, so the session shows lights only.
function terminalApp(env) {
  if (env.TMUX || env.STY) return null;
  return TERMINALS.get(env.TERM_PROGRAM) ?? null;
}

export function hookEvent(raw, owner, env = process.env, at = Date.now()) {
  if (!owner || env.CLAUDE_CODE_REMOTE === "true" || raw?.agent_id) return null;
  // Background sessions have a TTY but no terminal tab. Claude Code removes CLAUDE_CODE_SESSION_KIND
  // from the hook environment, so the job directory identifies them instead.
  if (env.CLAUDE_JOB_DIR) return null;
  const { session_id: id, hook_event_name: event } = raw ?? {};
  if (typeof id !== "string" || !/^[\w-]{1,128}$/.test(id) || !STATES.has(event)) return null;
  if (event === "PreToolUse" && raw.tool_name !== "AskUserQuestion") return null;
  const cwd = typeof raw.cwd === "string" && raw.cwd.startsWith("/") ? raw.cwd : null;
  if (isDesktop(env)) {
    const desktopId = env.CLAUDE_CODE_HOST_SESSION_ID;
    if (!isDesktopId(desktopId)) return null;
    return { id, event, at, owner, cwd, app: "desktop", desktopId };
  }
  // A process without a TTY outside Claude Desktop, such as claude -p in a script, has no tab to show.
  if (!owner.tty && event !== "SessionEnd") return null;
  return { id, event, at, owner, cwd, app: terminalApp(env) };
}

function sameOwner(a, b) {
  return a?.pid === b.pid && a.tty === b.tty && a.started === b.started;
}

// Whether an event may come from a different process than the one that owns the session so far.
function mayChangeProcess(update, current) {
  // A restarted session announces its new process with SessionStart.
  if (update.event === "SessionStart") return true;
  if (update.app !== "desktop") return false;
  // Claude Desktop gives a session a new process each time it resumes it, and a prompt
  // may arrive before the helper has seen that SessionStart.
  if (current.stoppedAt) return true;
  return update.event === "UserPromptSubmit";
}

function isRunning(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code !== "ESRCH";
  }
}

async function listFolders(path) {
  try {
    const entries = await readdir(path, { withFileTypes: true });
    return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}

// Claude Desktop keeps each Code session in <account>/<organization>/<desktopId>.json.
// Returns the file's text, or null when no folder has it.
async function readDesktopSessionFile(base, desktopId) {
  for (const account of await listFolders(base)) {
    for (const organization of await listFolders(join(base, account))) {
      try {
        return await readFile(join(base, account, organization, `${desktopId}.json`), "utf8");
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
    }
  }
  return null;
}

// Reads Claude Desktop's own record of a session. Returns "active", "archived", "missing", or
// "unknown" when the record can't be read right now, for example while the app rewrites it.
export async function desktopSessionState(desktopId, base = DESKTOP_SESSIONS) {
  if (!isDesktopId(desktopId)) return "unknown";
  let text;
  try {
    text = await readDesktopSessionFile(base, desktopId);
  } catch {
    return "unknown";
  }
  if (text === null) return "missing";
  let record;
  try {
    record = JSON.parse(text);
  } catch {
    return "unknown";
  }
  if (record.isArchived === true) return "archived";
  return "active";
}

export class Sessions {
  items = new Map();
  ended = new Map();
  selectedId = null;

  receive(update) {
    const state = STATES.get(update?.event);
    if (!state || typeof update.id !== "string" || !/^[\w-]{1,128}$/.test(update.id)
      || !Number.isSafeInteger(update.owner?.pid) || update.owner.pid < 2 || !Number.isFinite(update.at)) return false;
    const current = this.items.get(update.id);
    if (current && current.at > update.at) return false;
    const desktop = update.app === "desktop";
    if (desktop) {
      if (!isDesktopId(update.desktopId)) return false;
      if (current && current.desktopId !== update.desktopId) return false;
    }
    if (state === "closed") {
      // Only the process that owns the session can end it.
      if (current?.owner.pid !== update.owner.pid) return false;
      if (update.owner.started && !sameOwner(current.owner, update.owner)) return false;
      // Claude Desktop stops a session's process on quit, update or memory pressure while the session stays
      // in its sidebar, so the Agent Key stays until releaseArchived finds the session archived or deleted.
      if (current.app === "desktop") {
        this.items.set(update.id, { ...current, at: update.at, stoppedAt: update.at });
        return true;
      }
      this.ended.set(update.id, update.at);
      if (this.ended.size > 64) this.ended.delete(this.ended.keys().next().value);
      return this.remove(update.id);
    }
    // Terminal sessions are found by their TTY. Desktop sessions have none.
    if (!desktop && !TTY.test(update.owner.tty)) return false;
    if (typeof update.owner.started !== "string") return false;
    // Claude Desktop starts spare sessions before anyone uses them, so a desktop session takes a key on its first prompt.
    if (desktop && !current && update.event !== "UserPromptSubmit") return false;
    if (this.ended.has(update.id)) {
      if (update.event !== "SessionStart" || this.ended.get(update.id) > update.at) return false;
      this.ended.delete(update.id);
    }
    if (current && !sameOwner(current.owner, update.owner) && !mayChangeProcess(update, current)) return false;
    for (const session of this.items.values()) {
      if (session.id !== update.id && sameOwner(session.owner, update.owner)) {
        if (update.event !== "SessionStart" || session.at > update.at) return false;
        this.remove(session.id);
      }
    }
    if (!current && this.items.size >= 64) return false;
    let nextState = state;
    // Resuming a desktop session keeps the state it showed before the app stopped it.
    if (desktop && current && update.event === "SessionStart") nextState = current.state;
    this.items.set(update.id, { ...update, state: nextState });
    if (update.event === "UserPromptSubmit") this.selectedId = update.id;
    return true;
  }

  remove(id) {
    if (this.selectedId === id) this.selectedId = null;
    return this.items.delete(id);
  }

  prune(now = Date.now()) {
    let changed = false;
    for (const session of this.items.values()) {
      if (isRunning(session.owner.pid)) continue;
      if (session.app !== "desktop") {
        if (this.remove(session.id)) changed = true;
        continue;
      }
      // A desktop session whose process ended without SessionEnd is stopped, not gone.
      if (!session.stoppedAt) this.items.set(session.id, { ...session, stoppedAt: now });
    }
    return changed;
  }

  // Frees the keys of stopped desktop sessions that Claude Desktop has archived or deleted.
  async releaseArchived(readState = desktopSessionState, now = Date.now()) {
    const stopped = [...this.items.values()].filter((session) => session.app === "desktop" && session.stoppedAt);
    let changed = false;
    for (const session of stopped) {
      if (now - session.stoppedAt < ARCHIVE_DELAY) continue;
      const state = await readState(session.desktopId);
      if (state !== "archived" && state !== "missing") continue;
      // The app may have resumed the session while its file was being read.
      if (this.items.get(session.id)?.stoppedAt !== session.stoppedAt) continue;
      if (this.remove(session.id)) changed = true;
    }
    return changed;
  }

  slots() {
    const active = [...this.items.values()].slice(0, 6);
    return Array.from({ length: 6 }, (_, index) => active[index] ?? null);
  }

  status() {
    return this.slots().map((session) => session && ({
      name: `${basename(session.cwd || "/Session")} · ${session.id.slice(0, 8)}`,
      state: session.state,
      tty: session.owner.tty,
      app: session.app,
      stopped: Boolean(session.stoppedAt),
    }));
  }
}

const SELECT_TAB = `
on run argv
  set wantedTTY to item 1 of argv
  if application "Terminal" is not running then error "Terminal is not running."
  tell application "Terminal"
    repeat with candidate in (every window)
      set targetID to id of candidate
      set targetWindow to window id targetID
      repeat with candidateTab in (every tab of targetWindow)
        if tty of candidateTab is wantedTTY then
          set targetTab to first tab of targetWindow whose tty is wantedTTY
          set selected of targetTab to true
          activate
          if miniaturized of targetWindow then set miniaturized of targetWindow to false
          set frontmost of targetWindow to true
          repeat 10 times
            if (id of front window is targetID) and (tty of selected tab of front window is wantedTTY) then return
            delay 0.1
          end repeat
          error "Terminal did not activate the session."
        end if
      end repeat
    end repeat
    error "The session is no longer in Terminal."
  end tell
end run`;

// iTerm2 and Ghostty expose each session's TTY, so they are matched as exactly as Terminal tabs.
const SELECT_ITERM = `
on run argv
  set wantedTTY to item 1 of argv
  if application id "com.googlecode.iterm2" is not running then error "iTerm2 is not running."
  tell application id "com.googlecode.iterm2"
    repeat with candidateWindow in windows
      repeat with candidateTab in tabs of candidateWindow
        repeat with candidateSession in sessions of candidateTab
          if tty of candidateSession is wantedTTY then
            select candidateWindow
            select candidateTab
            select candidateSession
            activate
            return
          end if
        end repeat
      end repeat
    end repeat
    error "The session is no longer in iTerm2."
  end tell
end run`;

const SELECT_GHOSTTY = `
on run argv
  set wantedTTY to item 1 of argv
  if application "Ghostty" is not running then error "Ghostty is not running."
  tell application "Ghostty"
    set matches to every terminal whose tty is wantedTTY
    if (count of matches) is 0 then error "The session is no longer in Ghostty."
    focus (item 1 of matches)
    activate
  end tell
end run`;

function scriptFailure(error, app, action) {
  const name = APPS[app];
  if (error.stderr?.includes("(-1743)")) {
    return new Error(`Allow the helper to control ${name} in macOS Privacy & Security → Automation.`);
  }
  // Ghostty releases without the AppleScript terminal dictionary reject its terms.
  if (app === "ghostty" && /\((-1708|-2741|-2753)\)/.test(error.stderr ?? "")) {
    return new Error("Update Ghostty to use Agent Keys with it.");
  }
  return new Error(`Could not ${action} in ${name}.`, { cause: error });
}

const FOCUS = { terminal: SELECT_TAB, iterm2: SELECT_ITERM, ghostty: SELECT_GHOSTTY };

// Claude Desktop opens claude://code/ links, but macOS can leave another app in front when the link
// comes from a background process, so the app is activated by bundle ID afterwards.
async function openDesktop(url, action, execute) {
  try {
    await execute("/usr/bin/open", [url], { timeout: 5000 });
    await execute("/usr/bin/open", ["-b", DESKTOP_BUNDLE], { timeout: 5000 });
  } catch (error) {
    throw new Error(`Could not ${action} in Claude Desktop.`, { cause: error });
  }
}

// claude://code/continue isn't in Claude Desktop's published link list; it backs the app's own
// "Continue Last Claude Code Session" menu item. It also resumes a session whose process has stopped,
// so the session's process isn't checked first.
async function focusDesktopSession(session, execute) {
  if (!isDesktopId(session.desktopId)) throw new Error("That Claude Desktop session has no session ID.");
  const url = `claude://code/continue?session=${encodeURIComponent(session.desktopId)}`;
  await openDesktop(url, "open the Claude Code session", execute);
}

export async function focusSession(session, ownerLookup = readOwner, execute = run) {
  if (session?.app === "desktop") return focusDesktopSession(session, execute);
  if (!FOCUS[session?.app]) {
    throw new Error("This session is outside Terminal, iTerm2, Ghostty and Claude Desktop, or uses a terminal multiplexer.");
  }
  if (!sameOwner(await ownerLookup(session.owner.pid), session.owner)) {
    throw new Error("That Claude Code session has closed.");
  }
  try {
    await execute("/usr/bin/osascript", ["-e", FOCUS[session.app], `/dev/${session.owner.tty}`], { timeout: 5000 });
  } catch (error) {
    throw scriptFailure(error, session.app, "activate the Claude Code session");
  }
}

// Terminal has no AppleScript command for a new tab, so it opens a window.
const NEW_TERMINAL = `
on run argv
  set projectPath to quoted form of item 2 of argv
  tell application "Terminal"
    do script "cd " & projectPath & " && claude"
    activate
  end tell
end run`;

const NEW_ITERM = `
on run argv
  set wantedTTY to item 1 of argv
  set startCommand to "cd " & (quoted form of item 2 of argv) & " && claude"
  if application id "com.googlecode.iterm2" is not running then error "iTerm2 is not running."
  tell application id "com.googlecode.iterm2"
    set targetID to missing value
    repeat with candidateWindow in windows
      repeat with candidateTab in tabs of candidateWindow
        repeat with candidateSession in sessions of candidateTab
          if tty of candidateSession is wantedTTY then set targetID to id of candidateWindow
        end repeat
      end repeat
    end repeat
    if targetID is missing value then
      set newSession to current session of (create window with default profile)
    else
      tell window id targetID to set newSession to current session of (create tab with default profile)
    end if
    tell newSession to write text startCommand
    activate
  end tell
end run`;

const NEW_GHOSTTY = `
on run argv
  set wantedTTY to item 1 of argv
  if application "Ghostty" is not running then error "Ghostty is not running."
  tell application "Ghostty"
    set surfaceConfig to new surface configuration
    set initial working directory of surfaceConfig to item 2 of argv
    set initial input of surfaceConfig to "claude" & linefeed
    set targetWindow to missing value
    repeat with candidateWindow in windows
      if (count of (every terminal of candidateWindow whose tty is wantedTTY)) > 0 then set targetWindow to contents of candidateWindow
    end repeat
    if targetWindow is missing value then
      new window with configuration surfaceConfig
    else
      new tab in targetWindow with configuration surfaceConfig
    end if
    activate
  end tell
end run`;

const NEW = { terminal: NEW_TERMINAL, iterm2: NEW_ITERM, ghostty: NEW_GHOSTTY };

const SCRATCH = /\/Library\/Application Support\/Claude\/scratch-workspaces\//;

// Sessions started without a project folder run in Claude Desktop's own scratch folder, which a new
// session shouldn't reuse, so New Chat opens the app's new-session page without a folder then.
function newDesktopSessionUrl(cwd) {
  if (!cwd || SCRATCH.test(cwd)) return "claude://code/new";
  return `claude://code/new?folder=${encodeURIComponent(cwd)}`;
}

export async function newSession(session, ownerLookup = readOwner, execute = run) {
  if (session?.app === "desktop") {
    await openDesktop(newDesktopSessionUrl(session.cwd), "open a new Claude Code session", execute);
    return;
  }
  if (!NEW[session?.app] || !session.cwd || !sameOwner(await ownerLookup(session.owner.pid), session.owner)) {
    throw new Error("Select an active Claude Code session in Terminal, iTerm2, Ghostty or Claude Desktop first.");
  }
  try {
    await execute("/usr/bin/osascript", ["-e", NEW[session.app], `/dev/${session.owner.tty}`, session.cwd], { timeout: 5000 });
  } catch (error) {
    throw scriptFailure(error, session.app, "open a new Claude Code session");
  }
}
