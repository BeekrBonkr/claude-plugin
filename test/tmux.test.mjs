import assert from "node:assert/strict";
import { test } from "node:test";
import { hookEvent } from "../src/sessions/identify.mjs";
import { focusSession, focusTmuxSession, newSession } from "../src/sessions/open-session.mjs";
import { detectTmux, parseClients } from "../src/sessions/tmux.mjs";

const owner = { pid: 100, tty: "pts/7", started: "9113" };
const lookup = async () => owner;
const raw = { session_id: "session-1", hook_event_name: "SessionStart", cwd: "/project" };
const tmuxEnv = { TMUX: "/tmp/tmux-1000/default,321,0", TMUX_PANE: "%4" };
const session = { owner, cwd: "/project", app: "tmux", target: { socket: "/tmp/tmux-1000/default", pane: "%4" } };

function recorder(replies = {}) {
  const calls = [];
  const execute = async (command, args) => {
    calls.push([command, ...args]);
    const key = Object.keys(replies).find((name) => [command, ...args].includes(name));
    let reply = "";
    if (key) reply = replies[key];
    if (reply instanceof Error) throw reply;
    return { stdout: reply };
  };
  const tmuxCalls = () => calls.filter(([command]) => command === "tmux").map((call) => call.slice(3).join(" "));
  return { calls, execute, tmuxCalls };
}

test("tmux sessions record their server and pane on Linux, and still show lights only on macOS", () => {
  assert.deepEqual(detectTmux(tmuxEnv, "linux"), { socket: "/tmp/tmux-1000/default", pane: "%4" });
  assert.equal(detectTmux(tmuxEnv, "darwin"), null);
  assert.equal(detectTmux({ TMUX: "relative,1,0", TMUX_PANE: "%4" }, "linux"), null);
  assert.equal(detectTmux({ TMUX: tmuxEnv.TMUX, TMUX_PANE: "4; rm" }, "linux"), null);
  assert.equal(detectTmux({ TMUX: tmuxEnv.TMUX }, "linux"), null);

  const linux = hookEvent(raw, owner, { ...tmuxEnv, KITTY_WINDOW_ID: "1" }, 100, { platform: "linux", windows: true });
  assert.equal(linux.app, "tmux");
  assert.deepEqual(linux.target, session.target);
  assert.equal(hookEvent(raw, owner, { TMUX: tmuxEnv.TMUX }, 100, { platform: "linux", windows: true }).app, null);
  assert.equal(hookEvent(raw, owner, { ...tmuxEnv, STY: "1.screen" }, 100, { platform: "linux", windows: true }).app, null);
  const mac = hookEvent(raw, { ...owner, tty: "ttys007" }, { ...tmuxEnv, TERM_PROGRAM: "Apple_Terminal" }, 100, { platform: "darwin", windows: false });
  assert.equal(mac.app, null);
  assert.equal("target" in mac, false);
});

test("tmux clients are listed most recently active first", () => {
  assert.deepEqual(parseClients("10 501 $1 /dev/pts/1\n20 502 $2 /dev/pts/2\n"), [
    { activity: 20, pid: 502, session: "$2", tty: "/dev/pts/2" },
    { activity: 10, pid: 501, session: "$1", tty: "/dev/pts/1" },
  ]);
  assert.deepEqual(parseClients(""), []);
});

test("a tmux key selects the pane, moving a client to it only when none shows it", async () => {
  const noTerminal = async () => null;
  const attached = recorder({ "display-message": "$2\n", "list-clients": "10 501 $1 /dev/pts/1\n20 502 $2 /dev/pts/2\n" });
  await focusTmuxSession(session, lookup, attached.execute, "linux", noTerminal);
  assert.deepEqual(attached.calls[0].slice(0, 3), ["tmux", "-S", "/tmp/tmux-1000/default"]);
  assert.deepEqual(attached.tmuxCalls().slice(2), ["select-window -t %4", "select-pane -t %4"]);

  const elsewhere = recorder({ "display-message": "$2\n", "list-clients": "10 501 $1 /dev/pts/1\n30 503 $3 /dev/pts/3\n" });
  await focusTmuxSession(session, lookup, elsewhere.execute, "linux", noTerminal);
  assert.equal(elsewhere.tmuxCalls().at(-1), "switch-client -c /dev/pts/3 -t $2");

  const detached = recorder({ "display-message": "$2\n", "list-clients": "" });
  await assert.rejects(focusTmuxSession(session, lookup, detached.execute, "linux", noTerminal), /No terminal is attached/);
  await assert.rejects(focusSession(session, async () => ({ ...owner, started: "1" }), detached.execute), /closed/);
  const absent = Object.assign(new Error("spawn tmux ENOENT"), { code: "ENOENT" });
  await assert.rejects(focusTmuxSession(session, lookup, recorder({ tmux: absent }).execute, "linux", noTerminal), /tmux command was not found/);
});

test("the terminal around the tmux client selects the client's tab", async () => {
  const environments = [];
  const environmentOf = async (pid) => {
    environments.push(pid);
    return { KITTY_WINDOW_ID: "9", KITTY_LISTEN_ON: "unix:@kitty" };
  };
  const { calls, execute } = recorder({ "display-message": "$2\n", "list-clients": "20 502 $2 /dev/pts/2\n" });
  await focusTmuxSession(session, lookup, execute, "linux", environmentOf);
  assert.deepEqual(environments, [502]);
  assert.ok(calls.some((call) => call.join(" ") === "kitty @ --to unix:@kitty focus-window --match id:9"));

  // Not written for macOS yet: only the pane is selected.
  const mac = recorder({ "display-message": "$2\n", "list-clients": "20 502 $2 /dev/ttys002\n" });
  await focusTmuxSession(session, lookup, mac.execute, "darwin", environmentOf);
  assert.deepEqual(environments, [502]);
  assert.ok(mac.calls.every(([command]) => command === "tmux"));
});

test("New Chat opens a tmux window next to the session's and starts claude in it", async () => {
  const { tmuxCalls, execute } = recorder({ "new-window": "%9\n" });
  await newSession(session, lookup, execute);
  assert.deepEqual(tmuxCalls(), ["new-window -a -t %4 -c /project -P -F #{pane_id}", "send-keys -t %9 claude Enter"]);
  await assert.rejects(newSession({ ...session, cwd: null }, lookup, execute), /Select an active/);
});
