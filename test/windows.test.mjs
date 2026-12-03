import assert from "node:assert/strict";
import { test } from "node:test";
import { canRaiseWindows, desktop, raiseSessionWindow, raiseWindow } from "../src/sessions/windows.mjs";

const owner = { pid: 100, tty: "pts/7", started: "9113" };
const gnomeEnv = { XDG_CURRENT_DESKTOP: "GNOME", XDG_SESSION_TYPE: "wayland" };
const absent = () => Object.assign(new Error("spawn ENOENT"), { code: "ENOENT" });

// Records each command and answers from a table keyed by any one of its arguments.
function recorder(replies = {}) {
  const calls = [];
  const execute = async (command, args) => {
    calls.push([command, ...args]);
    const key = Object.keys(replies).find((name) => [command, ...args].includes(name));
    let reply = "";
    if (key) reply = replies[key];
    if (typeof reply === "function") throw reply();
    if (reply instanceof Error) throw reply;
    return { stdout: reply };
  };
  return { calls, execute };
}

test("the desktop is read from the session's environment", () => {
  assert.equal(desktop({ HYPRLAND_INSTANCE_SIGNATURE: "x", XDG_CURRENT_DESKTOP: "Hyprland" }), "hyprland");
  assert.equal(desktop({ SWAYSOCK: "/run/sway.sock" }), "sway");
  assert.equal(desktop({ XDG_CURRENT_DESKTOP: "KDE", WAYLAND_DISPLAY: "wayland-0" }), "kde");
  assert.equal(desktop({ XDG_CURRENT_DESKTOP: "KDE", DISPLAY: ":0" }), "kde");
  assert.equal(desktop({ XDG_CURRENT_DESKTOP: "ubuntu:GNOME", XDG_SESSION_TYPE: "wayland" }), "gnome");
  assert.equal(desktop({ XDG_CURRENT_DESKTOP: "GNOME", XDG_SESSION_TYPE: "x11", DISPLAY: ":0" }), "x11");
  assert.equal(desktop({ XDG_CURRENT_DESKTOP: "XFCE", DISPLAY: ":0" }), "x11");
  // Other Wayland compositors have no window activation the plugin can use.
  assert.equal(desktop({ XDG_CURRENT_DESKTOP: "COSMIC", WAYLAND_DISPLAY: "wayland-0", DISPLAY: ":1" }), null);
  assert.equal(desktop({}), null);
});

test("Hyprland focuses the window by address, with the Lua dispatcher first", async () => {
  const clients = JSON.stringify([{ pid: 7, address: "0xaa" }, { pid: 9, address: "0xbb" }]);
  const plain = recorder({ clients, focuswindow: "ok\n" });
  assert.equal(await raiseWindow([8, 9], plain.execute, { HYPRLAND_INSTANCE_SIGNATURE: "x" }), true);
  assert.deepEqual(plain.calls.slice(1), [
    ["hyprctl", "dispatch", 'hl.dsp.focus({ window = "address:0xbb" })'],
    ["hyprctl", "dispatch", "focuswindow", "address:0xbb"],
  ]);
  const lua = recorder({ clients, dispatch: "ok\n" });
  assert.equal(await raiseWindow([9], lua.execute, { HYPRLAND_INSTANCE_SIGNATURE: "x" }), true);
  assert.equal(lua.calls.length, 2);
  assert.equal(await raiseWindow([8], recorder({ clients }).execute, { HYPRLAND_INSTANCE_SIGNATURE: "x" }), false);
});

test("Sway focuses tiled and floating windows by container id", async () => {
  const tree = JSON.stringify({ nodes: [{ nodes: [{ id: 12, pid: 9 }], floating_nodes: [{ id: 13, pid: 5 }] }] });
  const sway = recorder({ get_tree: tree });
  assert.equal(await raiseWindow([5], sway.execute, { SWAYSOCK: "s" }), true);
  assert.deepEqual(sway.calls.at(-1), ["swaymsg", "[con_id=13] focus"]);
  assert.equal(await raiseWindow([4], recorder({ get_tree: tree }).execute, { SWAYSOCK: "s" }), false);
});

test("X11 and KDE raise the most recent window of the first pid that has one", async () => {
  const x11 = recorder({ 9: "111\n222\n" });
  assert.equal(await raiseWindow([8, 9], x11.execute, { DISPLAY: ":0" }), true);
  assert.deepEqual(x11.calls, [
    ["xdotool", "search", "--onlyvisible", "--pid", "8"],
    ["xdotool", "search", "--pid", "8"],
    ["xdotool", "search", "--onlyvisible", "--pid", "9"],
    ["xdotool", "windowactivate", "222"],
  ]);
  assert.equal(await raiseWindow([8], recorder().execute, { DISPLAY: ":0" }), false);
  await assert.rejects(raiseWindow([8], recorder({ xdotool: absent }).execute, { DISPLAY: ":0" }), /Install xdotool/);

  const kde = recorder({ search: "{aaaa}\n" });
  assert.equal(await raiseWindow([8], kde.execute, { XDG_CURRENT_DESKTOP: "KDE" }), true);
  assert.deepEqual(kde.calls, [["kdotool", "search", "--all", "--pid", "8"], ["kdotool", "windowactivate", "{aaaa}"]]);
  await assert.rejects(raiseWindow([8], recorder({ kdotool: absent }).execute, { XDG_CURRENT_DESKTOP: "KDE" }), /Install kdotool/);
});

test("GNOME Wayland raises windows through the Window Calls extension", async () => {
  const windows = '   [{"id":77,"pid":9,"title":"it\'s"}]\n';
  const gnome = recorder({ "org.gnome.Shell.Extensions.Windows.List": windows });
  assert.equal(await raiseWindow([9], gnome.execute, gnomeEnv), true);
  assert.deepEqual(gnome.calls.at(-1), ["dbus-send", "--session", "--print-reply=literal", "--dest=org.gnome.Shell",
    "/org/gnome/Shell/Extensions/Windows", "org.gnome.Shell.Extensions.Windows.Activate", "uint32:77"]);
  const broken = recorder({ "org.gnome.Shell.Extensions.Windows.List": windows, "org.gnome.Shell.Extensions.Windows.Activate": new Error("w is not defined") });
  await assert.rejects(raiseWindow([9], broken.execute, gnomeEnv), /Update the extension/);
  await assert.rejects(raiseWindow([9], recorder({ "dbus-send": new Error("no such object") }).execute, gnomeEnv), /Install the Window Calls/);
});

test("only GNOME needs a command to know whether windows can be raised", async () => {
  const introspection = '<interface name="org.gnome.Shell.Extensions.Windows"><method name="Activate">';
  assert.equal(await canRaiseWindows(recorder({ "dbus-send": introspection }).execute, gnomeEnv), true);
  assert.equal(await canRaiseWindows(recorder({ "dbus-send": "<node/>" }).execute, gnomeEnv), false);
  assert.equal(await canRaiseWindows(recorder({ "dbus-send": new Error("no such object") }).execute, gnomeEnv), false);
  const none = recorder();
  assert.equal(await canRaiseWindows(none.execute, { SWAYSOCK: "s" }), true);
  assert.equal(await canRaiseWindows(none.execute, {}), false);
  assert.deepEqual(none.calls, []);
});

test("a session's window is found from the processes above it, after checking the session is still running", async () => {
  const x11 = recorder({ 41: "500\n" });
  const searched = [];
  const findOwners = async (pid) => {
    searched.push(pid);
    return [41, 1];
  };
  await raiseSessionWindow({ owner }, async () => owner, x11.execute, { DISPLAY: ":0" }, findOwners);
  assert.deepEqual(searched, [100]);
  assert.deepEqual(x11.calls.at(-1), ["xdotool", "windowactivate", "500"]);

  await assert.rejects(raiseSessionWindow({ owner }, async () => ({ ...owner, started: "1" }), x11.execute, { DISPLAY: ":0" }, findOwners), /closed/);
  await assert.rejects(raiseSessionWindow({ owner }, async () => owner, recorder().execute, { DISPLAY: ":0" }, findOwners),
    /terminal window could not be found/);
});
