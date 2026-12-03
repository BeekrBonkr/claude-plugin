// What happens when a Claude key on the device is pressed: an Agent Key brings its session forward,
// the joystick moves to the next or previous session, and New Chat opens a session next to the
// selected one. Other keys in the layer are plain keystrokes that Input sends itself.
import { APPS, WINDOW } from "../sessions/identify.mjs";
import { isLinuxTerminal, linuxTerminalName } from "../sessions/linux-terminals.mjs";
import { focusSession, newSession } from "../sessions/open-session.mjs";

const AGENT_KEY = /^claude\.agent\.([1-6])$/;
const SESSION_KEY = /^claude\.session\.(next|previous)$/;
const NEW_CHAT_KEY = "claude.new";
const MAX_QUEUED = 8;
// Input reports a release and then a click for the same press; the click is ignored within this time.
const CLICK_AFTER_RELEASE = 80;

function isClaudeKey(identifier) {
  return AGENT_KEY.test(identifier) || SESSION_KEY.test(identifier) || identifier === NEW_CHAT_KEY;
}

function describeSelection(session) {
  if (session.app === "desktop") return "Selected a session in Claude Desktop.";
  if (session.app === WINDOW) return `Raised the terminal window for ${session.owner.tty}.`;
  if (session.app === "tmux") return `Selected ${session.owner.tty} in tmux.`;
  if (isLinuxTerminal(session.app)) return `Selected ${session.owner.tty} in ${linuxTerminalName(session.app)}.`;
  return `Selected ${session.owner.tty} in ${APPS[session.app]}.`;
}

// sessions: the Sessions list.  refresh(): redraws the lights.  report(message): the last action, for status.
// onActivity(): keeps the helper from shutting down.  isStopped(): true once the helper is stopping.
// focus and openNew bring a session forward and open a new one; tests replace them.
export function createKeys({
  sessions, refresh, report, onActivity, isStopped, focus = focusSession, openNew = newSession,
}) {
  const down = new Set();
  const releasedAt = new Map();
  const queue = [];
  let running = false;

  // A key counts once: on release after a press, or on a click Input sends without a press.
  function countsAsPress(identifier, action) {
    if (action === "release") {
      if (!down.delete(identifier)) return false;
      releasedAt.set(identifier, Date.now());
      return true;
    }
    if (action !== "click") return false;
    if (down.has(identifier)) return false;
    const sinceRelease = Date.now() - (releasedAt.get(identifier) ?? 0);
    return sinceRelease >= CLICK_AFTER_RELEASE;
  }

  // The joystick moves through the sessions that can be brought forward, wrapping around.
  // Sessions without an app show lights only and are skipped.
  function neighbourSession(identifier) {
    const focusable = sessions.slots().filter((slot) => slot?.app);
    if (!focusable.length) return null;
    let step = 1;
    if (identifier.endsWith(".previous")) step = -1;
    let current = focusable.findIndex(({ id }) => id === sessions.selectedId);
    // With nothing selected, next goes to the first session and previous to the last one.
    if (current < 0 && step < 0) current = 0;
    return focusable[(current + step + focusable.length) % focusable.length];
  }

  function targetSession(identifier) {
    const agent = AGENT_KEY.exec(identifier);
    if (agent) return sessions.slots()[Number(agent[1]) - 1];
    return neighbourSession(identifier);
  }

  // Runs one key and returns the message status shows for it.
  async function runKey(identifier) {
    if (identifier === NEW_CHAT_KEY) {
      const selected = sessions.items.get(sessions.selectedId) ?? sessions.slots()[0];
      await openNew(selected);
      return "Opened a new Claude Code session.";
    }
    const session = targetSession(identifier);
    if (!session) throw new Error("No focusable Claude Code session is available.");
    await focus(session);
    sessions.selectedId = session.id;
    refresh();
    return describeSelection(session);
  }

  // Keys run one at a time, in the order they were pressed.
  async function runQueue() {
    if (running) return;
    running = true;
    try {
      while (queue.length && !isStopped()) {
        const identifier = queue.shift();
        try {
          report(await runKey(identifier));
        } catch (error) {
          report(error.message);
        }
      }
    } finally {
      running = false;
    }
  }

  // Input's keyTriggered event: { identifier, action } with action "press", "release" or "click".
  function handle({ identifier, action }) {
    if (!isClaudeKey(identifier)) return;
    if (action === "press") {
      down.add(identifier);
      return;
    }
    if (!countsAsPress(identifier, action)) return;
    onActivity();
    if (queue.length < MAX_QUEUED) queue.push(identifier);
    void runQueue();
  }

  // Forgets keys held down, for example after the device or layer changed.
  function reset() {
    down.clear();
    releasedAt.clear();
  }

  return { handle, reset };
}
