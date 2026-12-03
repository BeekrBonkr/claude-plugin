// Terminal, iTerm2 and Ghostty: bringing a session's tab forward and opening a new tab that runs
// claude, through AppleScript. Each script finds the session's tab by its TTY.
import { APPS, sameOwner } from "./identify.mjs";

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

const FOCUS_SCRIPTS = { terminal: SELECT_TAB, iterm2: SELECT_ITERM, ghostty: SELECT_GHOSTTY };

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

const NEW_SCRIPTS = { terminal: NEW_TERMINAL, iterm2: NEW_ITERM, ghostty: NEW_GHOSTTY };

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

// The session's process must still be the one that owns the TTY; otherwise the TTY may now belong
// to another program.
async function isStillRunning(session, ownerLookup) {
  const owner = await ownerLookup(session.owner.pid);
  return sameOwner(owner, session.owner);
}

export function isTerminalApp(app) {
  return Boolean(FOCUS_SCRIPTS[app]);
}

export async function focusTerminalSession(session, ownerLookup, execute) {
  if (!await isStillRunning(session, ownerLookup)) throw new Error("That Claude Code session has closed.");
  const args = ["-e", FOCUS_SCRIPTS[session.app], `/dev/${session.owner.tty}`];
  try {
    await execute("/usr/bin/osascript", args, { timeout: 5000 });
  } catch (error) {
    throw scriptFailure(error, session.app, "activate the Claude Code session");
  }
}

// New Chat opens a tab next to the selected session, in the same folder.
export async function newTerminalSession(session, ownerLookup, execute) {
  const noSession = new Error("Select an active Claude Code session in Terminal, iTerm2, Ghostty or Claude Desktop first.");
  if (!session.cwd) throw noSession;
  if (!await isStillRunning(session, ownerLookup)) throw noSession;
  const args = ["-e", NEW_SCRIPTS[session.app], `/dev/${session.owner.tty}`, session.cwd];
  try {
    await execute("/usr/bin/osascript", args, { timeout: 5000 });
  } catch (error) {
    throw scriptFailure(error, session.app, "open a new Claude Code session");
  }
}
