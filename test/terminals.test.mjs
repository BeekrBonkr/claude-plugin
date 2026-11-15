import assert from "node:assert/strict";
import { test } from "node:test";
import { stateDirectory } from "../src/platform.mjs";
import { focusSession, locate, newSession, reach } from "../src/terminals.mjs";
import { canRaise, desktop, raiseWindow } from "../src/windows.mjs";

const owner = { pid: 100, tty: "pts/7", started: "9113" };
const lookup = async () => owner;
const kitty = { KITTY_WINDOW_ID: "42", KITTY_LISTEN_ON: "unix:/tmp/kitty-1" };
const wezterm = { TERM_PROGRAM: "WezTerm", WEZTERM_PANE: "5", WEZTERM_UNIX_SOCKET: "/run/user/1000/wezterm/gui-sock-9" };
const konsole = { KONSOLE_DBUS_SERVICE: "org.kde.konsole-123", KONSOLE_DBUS_SESSION: "/Sessions/3", KONSOLE_DBUS_WINDOW: "/Windows/1" };
const tmux = { TMUX: "/tmp/tmux-1000/default,321,0", TMUX_PANE: "%4" };

// Records each command and answers from a table keyed by the first distinguishing argument.
function recorder(replies = {}) {
  const calls = [];
  const execute = async (command, args, options) => {
    calls.push([command, ...args]);
    const key = Object.keys(replies).find((name) => [command, ...args].includes(name));
    const reply = key ? replies[key] : "";
    if (reply instanceof Error) throw reply;
    return { stdout: reply, options };
  };
  return { calls, execute };
}

test("the data folder follows each platform's convention", () => {
  assert.equal(stateDirectory({ WORKLOUDER_STATE_DIR: "/custom" }, "linux"), "/custom");
  assert.match(stateDirectory({}, "darwin"), /Library\/Application Support\/Work Louder\/Claude Code$/);
  assert.match(stateDirectory({}, "linux"), /\.local\/share\/work-louder\/claude-code$/);
  assert.equal(stateDirectory({ XDG_DATA_HOME: "/data" }, "linux"), "/data/work-louder/claude-code");
  assert.match(stateDirectory({ XDG_DATA_HOME: "relative" }, "linux"), /\.local\/share\/work-louder\/claude-code$/);
});

test("sessions record their terminal from its environment on Linux", () => {
  assert.deepEqual(locate(kitty, "linux"), { terminal: "kitty", target: { window: "42", socket: "unix:/tmp/kitty-1" }, mux: null });
  assert.deepEqual(locate(wezterm, "linux").target, { pane: "5", socket: wezterm.WEZTERM_UNIX_SOCKET });
  assert.deepEqual(locate(konsole, "linux").target, { service: "org.kde.konsole-123", window: "/Windows/1", session: "3" });
  assert.equal(locate({ ...konsole, KONSOLE_DBUS_SERVICE: "org.evil" }, "linux").terminal, null);
  // Ghostty has AppleScript only on macOS, and VTE terminals identify no tab at all.
  assert.equal(locate({ TERM_PROGRAM: "ghostty" }, "linux").terminal, null);
  assert.equal(locate({ PTYXIS_VERSION: "50.1", VTE_VERSION: "8401" }, "linux").terminal, null);
  // Inside tmux the terminal variables are stale, so only the pane is recorded.
  assert.deepEqual(locate({ ...kitty, ...tmux }, "linux"), { terminal: null, target: null, mux: { socket: "/tmp/tmux-1000/default", pane: "%4" } });
  assert.deepEqual(locate({ ...kitty, STY: "1.screen" }, "linux"), { terminal: null, target: null, mux: null });
  assert.equal(locate(wezterm, "darwin").terminal, "wezterm");
});

test("how far a key can reach depends on the terminal and the desktop", () => {
  assert.equal(reach({ terminal: "kitty" }, "linux", false), "exact");
  assert.equal(reach({ terminal: null, mux: { pane: "%1" } }, "darwin", false), "exact");
  assert.equal(reach({ terminal: "iterm2" }, "darwin", false), "exact");
  assert.equal(reach({ terminal: null }, "linux", true), "window");
  assert.equal(reach({ terminal: null }, "linux", false), null);
  assert.equal(reach({ terminal: null }, "darwin", true), null);
});

test("kitty, WezTerm and Konsole sessions are selected through each terminal's own interface", async () => {
  const { calls, execute } = recorder();
  for (const env of [kitty, wezterm, konsole]) {
    const message = await focusSession({ owner, ...locate(env, "linux") }, lookup, execute, "darwin");
    assert.match(message, /^Selected pts\/7 in (kitty|WezTerm|Konsole)\.$/);
  }
  assert.deepEqual(calls, [
    ["kitty", "@", "--to", "unix:/tmp/kitty-1", "focus-window", "--match", "id:42"],
    ["wezterm", "cli", "activate-pane", "--pane-id", "5"],
    ["dbus-send", "--session", "--print-reply", "--dest=org.kde.konsole-123", "/Windows/1",
      "org.kde.konsole.Window.setCurrentSession", "int32:3"],
  ]);
  await assert.rejects(focusSession({ owner, ...locate(kitty, "linux") }, async () => ({ ...owner, started: "1" }), execute, "darwin"), /closed/);
  await assert.rejects(focusSession({ owner, ...locate({ KITTY_WINDOW_ID: "42" }, "linux") }, lookup, execute, "darwin"),
    /allow_remote_control and listen_on/);
  const absent = Object.assign(new Error("spawn kitty ENOENT"), { code: "ENOENT" });
  await assert.rejects(focusSession({ owner, ...locate(kitty, "linux") }, lookup, recorder({ kitty: absent }).execute, "darwin"),
    /kitty command was not found/);
});

test("WezTerm commands reach the session's own WezTerm instance", async () => {
  let seen;
  const execute = async (command, args, options) => { seen = options.env.WEZTERM_UNIX_SOCKET; return { stdout: "9\n" }; };
  await newSession({ owner, cwd: "/project", ...locate(wezterm, "linux") }, lookup, execute);
  assert.equal(seen, wezterm.WEZTERM_UNIX_SOCKET);
});

test("a tmux session selects its pane and moves a client to it when none shows it", async () => {
  const session = { owner, cwd: "/project", ...locate(tmux, "linux") };
  const attached = recorder({ "display-message": "$2\n", "list-clients": "10 501 $1 /dev/pts/1\n20 502 $2 /dev/pts/2\n" });
  assert.equal(await focusSession(session, lookup, attached.execute, "darwin"), "Selected pts/7 in tmux.");
  const sent = attached.calls.map((call) => call.slice(3).join(" "));
  assert.deepEqual(attached.calls[0].slice(0, 3), ["tmux", "-S", "/tmp/tmux-1000/default"]);
  assert.deepEqual(sent.slice(2), ["select-window -t %4", "select-pane -t %4"]);

  const elsewhere = recorder({ "display-message": "$2\n", "list-clients": "10 501 $1 /dev/pts/1\n30 503 $3 /dev/pts/3\n" });
  await focusSession(session, lookup, elsewhere.execute, "darwin");
  assert.deepEqual(elsewhere.calls.at(-1).slice(3), ["switch-client", "-c", "/dev/pts/3", "-t", "$2"]);

  const detached = recorder({ "display-message": "$2\n", "list-clients": "" });
  await assert.rejects(focusSession(session, lookup, detached.execute, "darwin"), /No terminal is attached/);
});

test("New Chat opens a tab next to the selected session in each terminal", async () => {
  const { calls, execute } = recorder({ launch: "43\n", spawn: "6\n", "org.kde.konsole.Window.newSession": "   int32 8\n", "new-window": "%9\n" });
  for (const env of [kitty, wezterm, konsole, tmux]) {
    await newSession({ owner, cwd: "/project", ...locate(env, "linux") }, lookup, execute);
  }
  assert.deepEqual(calls.map((call) => call.slice(call[0] === "kitty" ? 4 : call[0] === "tmux" ? 3 : 1)), [
    ["launch", "--type=tab", "--match", "window_id:42", "--cwd=/project"],
    ["send-text", "--match", "id:43", "claude\\r"],
    ["cli", "spawn", "--pane-id", "5", "--cwd", "/project"],
    ["cli", "send-text", "--pane-id", "6", "--no-paste", "claude\r"],
    ["--session", "--print-reply", "--dest=org.kde.konsole-123", "/Windows/1", "org.kde.konsole.Window.newSession", "string:", "string:/project"],
    ["--session", "--print-reply", "--dest=org.kde.konsole-123", "/Sessions/8", "org.kde.konsole.Session.runCommand", "string:claude"],
    ["new-window", "-a", "-t", "%4", "-c", "/project", "-P", "-F", "#{pane_id}"],
    ["send-keys", "-t", "%9", "claude", "Enter"],
  ]);
  await assert.rejects(newSession({ owner, cwd: "/project", terminal: null, mux: null }, lookup, execute), /supported terminal or tmux/);
});

test("each Linux desktop raises a window by the PID that owns it", async () => {
  assert.equal(desktop({ HYPRLAND_INSTANCE_SIGNATURE: "x", XDG_CURRENT_DESKTOP: "Hyprland" }), "hyprland");
  assert.equal(desktop({ SWAYSOCK: "/run/sway.sock" }), "sway");
  assert.equal(desktop({ XDG_CURRENT_DESKTOP: "KDE", WAYLAND_DISPLAY: "wayland-0" }), "kde");
  assert.equal(desktop({ XDG_CURRENT_DESKTOP: "GNOME", XDG_SESSION_TYPE: "wayland" }), "gnome");
  assert.equal(desktop({ XDG_CURRENT_DESKTOP: "GNOME", XDG_SESSION_TYPE: "x11", DISPLAY: ":0" }), "x11");
  assert.equal(desktop({}), null);

  const hyprland = recorder({ clients: JSON.stringify([{ pid: 7, address: "0xaa" }, { pid: 9, address: "0xbb" }]), focuswindow: "ok\n" });
  assert.equal(await raiseWindow([8, 9], hyprland.execute, { HYPRLAND_INSTANCE_SIGNATURE: "x" }), true);
  assert.deepEqual(hyprland.calls.slice(1), [
    ["hyprctl", "dispatch", 'hl.dsp.focus({ window = "address:0xbb" })'],
    ["hyprctl", "dispatch", "focuswindow", "address:0xbb"],
  ]);
  const lua = recorder({ clients: JSON.stringify([{ pid: 9, address: "0xbb" }]), dispatch: "ok\n" });
  assert.equal(await raiseWindow([9], lua.execute, { HYPRLAND_INSTANCE_SIGNATURE: "x" }), true);
  assert.equal(lua.calls.length, 2);

  const sway = recorder({ get_tree: JSON.stringify({ nodes: [{ nodes: [{ id: 12, pid: 9 }], floating_nodes: [{ id: 13, pid: 5 }] }] }) });
  assert.equal(await raiseWindow([5], sway.execute, { SWAYSOCK: "s" }), true);
  assert.deepEqual(sway.calls.at(-1), ["swaymsg", "[con_id=13] focus"]);

  const x11 = recorder({ 9: "111\n222\n" });
  assert.equal(await raiseWindow([8, 9], x11.execute, { DISPLAY: ":0" }), true);
  assert.deepEqual(x11.calls.at(-1), ["xdotool", "windowactivate", "222"]);
  assert.equal(await raiseWindow([8], recorder().execute, { DISPLAY: ":0" }), false);
  const absent = Object.assign(new Error("ENOENT"), { code: "ENOENT" });
  await assert.rejects(raiseWindow([8], recorder({ kdotool: absent }).execute, { XDG_CURRENT_DESKTOP: "KDE" }), /Install kdotool/);
  const kde = recorder({ search: "{aaaa}\n" });
  await raiseWindow([8], kde.execute, { XDG_CURRENT_DESKTOP: "KDE" });
  assert.deepEqual(kde.calls, [["kdotool", "search", "--all", "--pid", "8"], ["kdotool", "windowactivate", "{aaaa}"]]);

  const gnomeEnv = { XDG_CURRENT_DESKTOP: "GNOME", XDG_SESSION_TYPE: "wayland" };
  const windows = `   [{"id":77,"pid":9,"title":"it's"}]\n`;
  const gnome = recorder({ "org.gnome.Shell.Extensions.Windows.List": windows });
  assert.equal(await raiseWindow([9], gnome.execute, gnomeEnv), true);
  assert.deepEqual(gnome.calls.at(-1).slice(-2), ["org.gnome.Shell.Extensions.Windows.Activate", "uint32:77"]);
  const broken = recorder({ "org.gnome.Shell.Extensions.Windows.List": windows, "org.gnome.Shell.Extensions.Windows.Activate": new Error("w is not defined") });
  await assert.rejects(raiseWindow([9], broken.execute, gnomeEnv), /Update the extension/);
  await assert.rejects(raiseWindow([9], recorder({ "dbus-send": new Error("no such object") }).execute, gnomeEnv), /Install the Window Calls/);
  assert.equal(await canRaise(recorder({ "dbus-send": new Error("no such object") }).execute, gnomeEnv), false);
  assert.equal(await canRaise(recorder().execute, { SWAYSOCK: "s" }), true);
});
