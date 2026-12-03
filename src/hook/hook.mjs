// Runs once per Claude Code hook event (hooks/hooks.json), then exits. It works out which session
// the event belongs to and passes it to the helper, which keeps all state.
import { openSetup } from "../cli/open-setup.mjs";
import { callHelper } from "../shared/helper-connection.mjs";
import { hookEvent, readOwner } from "../sessions/identify.mjs";

const MAX_INPUT = 4 * 1024 * 1024;

// Returns the hook's JSON input, or null when it's too large.
async function readInput() {
  const parts = [];
  let size = 0;
  for await (const part of process.stdin) {
    size += part.length;
    if (size > MAX_INPUT) return null;
    parts.push(part);
  }
  return JSON.parse(Buffer.concat(parts).toString("utf8"));
}

// The process may already be gone at SessionEnd; its pid alone is still enough to end its session.
async function findOwner(pid, eventName) {
  const owner = await readOwner(pid);
  if (owner) return owner;
  if (eventName === "SessionEnd" && pid > 1) return { pid };
  return null;
}

// First-run setup opens on a session's first event. Claude Desktop starts spare sessions when it
// launches, so a desktop session's first event is its first prompt, not SessionStart.
function isFirstEvent(event) {
  if (event.app === "desktop") return event.event === "UserPromptSubmit";
  return event.event === "SessionStart";
}

export async function runHook() {
  try {
    if (process.env.CLAUDE_CODE_REMOTE === "true") return;
    const at = Date.now();
    const raw = await readInput();
    if (!raw) return;
    // scripts/worklouder sets WORKLOUDER_OWNER_PID to its parent: the Claude Code process.
    const pid = Number(process.env.WORKLOUDER_OWNER_PID) || process.ppid;
    const owner = await findOwner(pid, raw.hook_event_name);
    const event = hookEvent(raw, owner, process.env, at);
    if (!event) return;
    // Ending a session never starts a helper: with none running there's nothing to end.
    const start = event.event !== "SessionEnd";
    await callHelper("event", event, { startup: 1100, timeout: 450, start });
    if (isFirstEvent(event)) await openSetup(true);
  } catch {
    // A device or helper failure must never interrupt Claude Code.
  }
}
