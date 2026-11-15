import { basename } from "node:path";
import { sameOwner, TTY } from "./platform.mjs";
import { locate } from "./terminals.mjs";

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
export function hookEvent(raw, owner, env = process.env, at = Date.now(), platform = process.platform) {
  if (!owner || env.CLAUDE_CODE_REMOTE === "true" || raw?.agent_id) return null;
  const { session_id: id, hook_event_name: event } = raw ?? {};
  if (typeof id !== "string" || !/^[\w-]{1,128}$/.test(id) || !STATES.has(event)) return null;
  if (event === "PreToolUse" && raw.tool_name !== "AskUserQuestion") return null;
  const cwd = typeof raw.cwd === "string" && raw.cwd.startsWith("/") ? raw.cwd : null;
  return { id, event, at, owner, cwd, ...locate(env, platform) };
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
    if (state === "closed") {
      if (current?.owner.pid !== update.owner.pid || (update.owner.tty && !sameOwner(current.owner, update.owner))) return false;
      this.ended.set(update.id, update.at);
      if (this.ended.size > 64) this.ended.delete(this.ended.keys().next().value);
      return this.remove(update.id);
    }
    if (!TTY.test(update.owner.tty) || typeof update.owner.started !== "string") return false;
    if (this.ended.has(update.id)) {
      if (update.event !== "SessionStart" || this.ended.get(update.id) > update.at) return false;
      this.ended.delete(update.id);
    }
    if (current && !sameOwner(current.owner, update.owner) && update.event !== "SessionStart") return false;
    for (const session of this.items.values()) {
      if (session.id !== update.id && sameOwner(session.owner, update.owner)) {
        if (update.event !== "SessionStart" || session.at > update.at) return false;
        this.remove(session.id);
      }
    }
    if (!current && this.items.size >= 64) return false;
    this.items.set(update.id, { ...update, state });
    if (update.event === "UserPromptSubmit") this.selectedId = update.id;
    return true;
  }

  remove(id) {
    if (this.selectedId === id) this.selectedId = null;
    return this.items.delete(id);
  }

  prune() {
    let changed = false;
    for (const { id, owner } of this.items.values()) {
      try { process.kill(owner.pid, 0); }
      catch (error) { if (error.code === "ESRCH") changed = this.remove(id) || changed; }
    }
    return changed;
  }

  slots() {
    const active = [...this.items.values()].slice(0, 6);
    return Array.from({ length: 6 }, (_, index) => active[index] ?? null);
  }

  status(reach = () => null) {
    return this.slots().map((session) => session && ({
      name: `${basename(session.cwd || "/Session")} · ${session.id.slice(0, 8)}`,
      state: session.state,
      tty: session.owner.tty,
      terminal: session.terminal,
      reach: reach(session),
    }));
  }
}
