import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { openBrowser } from "../src/cli/open-setup.mjs";
import { printStatus } from "../src/cli/print-status.mjs";
import { createKeys } from "../src/helper/keys.mjs";
import { hookEvent, readOwner } from "../src/sessions/identify.mjs";
import { parseStat, ptsName, readLinuxOwner, windowOwners } from "../src/sessions/linux-processes.mjs";
import { focusSession, newSession } from "../src/sessions/open-session.mjs";
import { Sessions } from "../src/sessions/sessions.mjs";
import { dataDirectory } from "../src/shared/locations.mjs";

const linux = { platform: "linux", windows: true };
const owner = { pid: 100, tty: "pts/7", started: "9113" };
const raw = { session_id: "session-1", hook_event_name: "SessionStart", cwd: "/home/me/project" };
const onLinux = { skip: process.platform !== "linux" && "reads /proc" };

test("the data folder is the XDG data folder on Linux and stays in Application Support on macOS", () => {
  assert.equal(dataDirectory({}, "darwin"), `${homedir()}/Library/Application Support/Work Louder/Claude Code`);
  assert.equal(dataDirectory({ XDG_DATA_HOME: "/data" }, "darwin"), `${homedir()}/Library/Application Support/Work Louder/Claude Code`);
  assert.equal(dataDirectory({}, "linux"), `${homedir()}/.local/share/work-louder/claude-code`);
  assert.equal(dataDirectory({ XDG_DATA_HOME: "/data" }, "linux"), "/data/work-louder/claude-code");
  // The XDG specification ignores a relative XDG_DATA_HOME.
  assert.equal(dataDirectory({ XDG_DATA_HOME: "data" }, "linux"), `${homedir()}/.local/share/work-louder/claude-code`);
  assert.equal(dataDirectory({ WORKLOUDER_STATE_DIR: "/custom", XDG_DATA_HOME: "/data" }, "linux"), "/custom");
});

test("the shell scripts pick the same data folder as the JavaScript", onLinux, () => {
  const script = fileURLToPath(new URL("../scripts/state-dir", import.meta.url));
  const shellState = (env) => execFileSync("/bin/sh", ["-c", '. "$0"; printf %s "$state"', script],
    { env: { HOME: homedir(), PATH: "/usr/bin:/bin", ...env }, encoding: "utf8" });
  for (const env of [{}, { XDG_DATA_HOME: "/data" }, { XDG_DATA_HOME: "data" }, { WORKLOUDER_STATE_DIR: "/custom" }]) {
    assert.equal(shellState(env), dataDirectory(env, "linux"));
  }
});

test("/proc stat lines give the parent, the pseudo-terminal and the start time", () => {
  // pts/0 is major 136, minor 0; pts/300 needs the high minor bits.
  assert.equal(ptsName(136 << 8), "pts/0");
  assert.equal(ptsName((136 << 8) | 44), "pts/44");
  assert.equal(ptsName((136 << 8) | (300 & 0xff) | ((300 & ~0xff) << 12)), "pts/300");
  assert.equal(ptsName(0), null);
  assert.equal(ptsName((4 << 8) | 1), null, "a virtual console is not a pseudo-terminal");
  const fields = (tty) => ["S", "41", "100", "100", String(tty), "100", "0", ...Array(12).fill("0"), "9113", "0"];
  // The command name can hold spaces and parentheses.
  assert.deepEqual(parseStat(`100 (claude (x) y) ${fields(136 << 8 | 7).join(" ")}\n`), { parent: 41, tty: "pts/7", started: "9113" });
  assert.deepEqual(parseStat(`100 (claude) ${fields(0).join(" ")}`), { parent: 41, tty: null, started: "9113" });
  assert.equal(parseStat("100 (claude) S 1"), null);
});

test("on Linux the session's process is read from /proc", onLinux, async () => {
  const self = await readLinuxOwner(process.pid);
  assert.equal(self.pid, process.pid);
  assert.match(self.started, /^[0-9]+$/);
  assert.deepEqual(await readOwner(process.pid, "linux"), self);
  assert.equal(await readOwner(1, "linux"), null);
  assert.equal(await readLinuxOwner(2 ** 30), null);
  // Every process above this one is a candidate window owner, nearest first, never this process itself.
  const owners = await windowOwners(process.pid);
  assert.ok(!owners.includes(process.pid));
  assert.ok(owners.length <= 4);
});

test("on Linux a terminal session raises its window where the desktop allows it, or shows lights only", () => {
  assert.equal(hookEvent(raw, owner, {}, 100, linux).app, "window");
  assert.equal(hookEvent(raw, owner, {}, 100, { platform: "linux", windows: false }).app, null);
  // macOS terminal names mean nothing on Linux.
  assert.equal(hookEvent(raw, owner, { TERM_PROGRAM: "ghostty" }, 100, { platform: "linux", windows: false }).app, null);
  assert.equal(hookEvent(raw, owner, { TMUX: "/tmp/tmux-1000/default,1,0" }, 100, linux).app, null);
  assert.equal(hookEvent(raw, owner, { STY: "1.screen" }, 100, linux).app, null);
  assert.equal(hookEvent(raw, { ...owner, tty: null }, {}, 100, linux), null);
  // macOS ignores the window flag.
  assert.equal(hookEvent(raw, { ...owner, tty: "ttys007" }, { TERM_PROGRAM: "vscode" }, 100, { platform: "darwin", windows: true }).app, null);

  const sessions = new Sessions();
  assert.equal(sessions.receive(hookEvent(raw, owner, {}, 100, linux)), true);
  assert.equal(sessions.status()[0].app, "window");
});

test("a window-only key refuses a closed session and New Chat explains it can't open a tab", async () => {
  const session = { owner, app: "window", cwd: "/home/me/project" };
  const calls = [];
  const execute = async (command, args) => {
    calls.push([command, ...args]);
    return { stdout: "111\n" };
  };
  await assert.rejects(focusSession(session, async () => ({ ...owner, started: "1" }), execute), /closed/);
  await assert.rejects(newSession(session, async () => owner, execute), /Start claude in a new tab yourself/);
  assert.deepEqual(calls, []);
});

test("status and key reports name window-only sessions", async () => {
  const lines = [];
  const log = console.log;
  console.log = (line) => lines.push(line);
  try {
    printStatus({
      input: "connected", port: 40001, portSource: "default", devices: [], selectedDevice: null,
      slots: [{ name: "project · session-", state: "idle", tty: "pts/7", app: "window" }, { name: "b · s", state: "idle", tty: "pts/8", app: null }],
      layers: { cli: true, desktop: false }, node: { version: "v22.23.4", path: "/node" },
    });
  } finally {
    console.log = log;
  }
  assert.ok(lines.includes("  1  project · session-  idle  pts/7 (window only)"));
  assert.ok(lines.includes("  2  b · s  idle  pts/8 (lights only)"));

  const reports = [];
  const slots = [{ id: "s1", app: "window", owner }, null, null, null, null, null];
  const keys = createKeys({
    sessions: { slots: () => slots, items: new Map([["s1", slots[0]]]), selectedId: null },
    refresh: () => {}, report: (message) => reports.push(message), onActivity: () => {}, isStopped: () => false,
    focus: async () => {}, openNew: async () => {},
  });
  keys.handle({ identifier: "claude.agent.1", action: "press" });
  keys.handle({ identifier: "claude.agent.1", action: "release" });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(reports, ["Raised the terminal window for pts/7."]);
});

test("setup opens with xdg-open on Linux and refuses other systems", async () => {
  const saved = process.env.WORKLOUDER_NO_OPEN;
  delete process.env.WORKLOUDER_NO_OPEN;
  try {
    await assert.rejects(openBrowser("http://127.0.0.1:1/", "win32"), /macOS and Linux/);
  } finally {
    if (saved !== undefined) process.env.WORKLOUDER_NO_OPEN = saved;
  }
});
