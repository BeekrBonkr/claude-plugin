// Linux: raising the terminal window a session runs in. Each desktop needs its own method, and on
// Wayland only the compositor can do it. This is the "window only" level: the window comes forward,
// but a terminal with several tabs stays on whichever tab was showing.
import { sameOwner } from "./identify.mjs";
import { windowOwners } from "./linux-processes.mjs";

const OPTIONS = { timeout: 2000 };
// The Window Calls GNOME Shell extension: https://extensions.gnome.org/extension/4724/window-calls/
const WINDOW_CALLS = "org.gnome.Shell.Extensions.Windows";
const WINDOW_CALLS_PATH = "/org/gnome/Shell/Extensions/Windows";
const WINDOW_CALLS_HINT = "Install the Window Calls GNOME extension to raise terminal windows on GNOME Wayland.";

// The desktop the session runs on, from its environment, or null when the plugin can't raise windows there.
export function desktop(env = process.env) {
  const name = (env.XDG_CURRENT_DESKTOP ?? "").toUpperCase();
  const wayland = env.XDG_SESSION_TYPE === "wayland" || Boolean(env.WAYLAND_DISPLAY);
  if (env.HYPRLAND_INSTANCE_SIGNATURE) return "hyprland";
  if (env.SWAYSOCK) return "sway";
  if (name.includes("KDE")) return "kde";
  if (name.includes("GNOME") && wayland) return "gnome";
  if (env.DISPLAY && !wayland) return "x11";
  return null;
}

function windowCalls(execute, method, ...args) {
  return execute("dbus-send", ["--session", "--print-reply=literal", "--dest=org.gnome.Shell",
    WINDOW_CALLS_PATH, method, ...args], OPTIONS);
}

function isMissingCommand(error) {
  return error?.code === "ENOENT";
}

function outputLines({ stdout }) {
  return stdout.split("\n").map((line) => line.trim()).filter(Boolean);
}

// The first window that belongs to one of the pids, trying the pids in order.
function firstWindow(pids, windows) {
  for (const pid of pids) {
    const found = windows.find((window) => window.pid === pid);
    if (found) return found;
  }
  return null;
}

// Every window in Sway's layout tree, tiled and floating.
function swayWindows(tree, found = []) {
  if (Number.isSafeInteger(tree?.pid)) found.push(tree);
  for (const child of [...(tree?.nodes ?? []), ...(tree?.floating_nodes ?? [])]) swayWindows(child, found);
  return found;
}

// xdotool and kdotool share a command line. Each entry of searches is one set of search flags to try.
// A terminal with several windows has them all under one pid; the most recent one is raised.
async function raiseWithTool(tool, hint, pids, execute, searches) {
  try {
    for (const pid of pids) {
      for (const flags of searches) {
        const found = await execute(tool, ["search", ...flags, "--pid", String(pid)], OPTIONS).catch((error) => {
          if (isMissingCommand(error)) throw error;
          // Both tools exit with 1 when nothing matches.
          return { stdout: "" };
        });
        const ids = outputLines(found);
        if (!ids.length) continue;
        await execute(tool, ["windowactivate", ids.at(-1)], OPTIONS);
        return true;
      }
    }
  } catch (error) {
    if (isMissingCommand(error)) throw new Error(hint);
    throw error;
  }
  return false;
}

const RAISE = {
  async hyprland(pids, execute) {
    const window = firstWindow(pids, JSON.parse((await execute("hyprctl", ["clients", "-j"], OPTIONS)).stdout));
    if (!window) return false;
    // Newer Hyprland releases take Lua dispatchers, older ones the plain form. Both print "ok".
    const lua = await execute("hyprctl", ["dispatch", `hl.dsp.focus({ window = "address:${window.address}" })`], OPTIONS)
      .catch(() => null);
    if (lua?.stdout.trim() === "ok") return true;
    const plain = await execute("hyprctl", ["dispatch", "focuswindow", `address:${window.address}`], OPTIONS);
    return plain.stdout.trim() === "ok";
  },
  async sway(pids, execute) {
    const tree = JSON.parse((await execute("swaymsg", ["-t", "get_tree"], OPTIONS)).stdout);
    const window = firstWindow(pids, swayWindows(tree));
    if (!window) return false;
    await execute("swaymsg", [`[con_id=${window.id}] focus`], OPTIONS);
    return true;
  },
  // Without --all, kdotool matches every window: its other selectors default to an empty pattern.
  kde: (pids, execute) => raiseWithTool("kdotool", "Install kdotool to raise terminal windows on KDE Plasma.",
    pids, execute, [["--all"]]),
  // --onlyvisible skips a terminal's hidden helper windows, but also a minimized terminal, so a second
  // search without it follows.
  x11: (pids, execute) => raiseWithTool("xdotool", "Install xdotool to raise terminal windows.",
    pids, execute, [["--onlyvisible"], []]),
  async gnome(pids, execute) {
    let listed;
    try {
      listed = await windowCalls(execute, `${WINDOW_CALLS}.List`);
    } catch {
      throw new Error(WINDOW_CALLS_HINT);
    }
    const window = firstWindow(pids, JSON.parse(listed.stdout.trim()));
    if (!window) return false;
    try {
      await windowCalls(execute, `${WINDOW_CALLS}.Activate`, `uint32:${window.id}`);
    } catch {
      throw new Error("The Window Calls extension found the terminal window but failed to raise it. Update the extension.");
    }
    return true;
  },
};

// Whether the session's desktop can raise windows. Only GNOME needs a command to find out, because
// it depends on an extension; everywhere else the environment is enough.
export async function canRaiseWindows(execute, env = process.env) {
  const name = desktop(env);
  if (name !== "gnome") return Boolean(name);
  try {
    const { stdout } = await windowCalls(execute, "org.freedesktop.DBus.Introspectable.Introspect");
    return stdout.includes("Activate");
  } catch {
    return false;
  }
}

// Resolves true when a window was raised and false when none belongs to the pids. Rejects with a
// message for the user when the desktop's tool is missing.
export async function raiseWindow(pids, execute, env = process.env) {
  const name = desktop(env);
  if (!name || !pids.length) return false;
  return RAISE[name](pids, execute);
}

// Raises the window of the terminal a process runs in: the nearest process above it that has a window.
// findOwners is replaced in tests.
export async function raiseProcessWindow(pid, execute, env = process.env, findOwners = windowOwners) {
  if (!await raiseWindow(await findOwners(pid), execute, env)) {
    throw new Error("The session's terminal window could not be found on this desktop.");
  }
}

export async function raiseSessionWindow(session, ownerLookup, execute, env = process.env, findOwners = windowOwners) {
  const owner = await ownerLookup(session.owner.pid);
  if (!sameOwner(owner, session.owner)) throw new Error("That Claude Code session has closed.");
  await raiseProcessWindow(session.owner.pid, execute, env, findOwners);
}
