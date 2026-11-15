// Linux: raise the window that belongs to one of a list of PIDs. Each desktop needs its own method, and
// Wayland lets only the compositor do it.
const options = { timeout: 2000 };
const WINDOW_CALLS = "org.gnome.Shell.Extensions.Windows";
const windowCalls = (run, method, ...args) => run("dbus-send", ["--session", "--print-reply=literal", "--dest=org.gnome.Shell",
  "/org/gnome/Shell/Extensions/Windows", method, ...args], options);
const WINDOW_CALLS_HINT = "Install the Window Calls GNOME extension to raise terminal windows on GNOME Wayland.";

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

const missing = (error) => error?.code === "ENOENT";
const lines = ({ stdout }) => stdout.split("\n").map((line) => line.trim()).filter(Boolean);
const first = (pids, windows) => {
  for (const pid of pids) {
    const found = windows.find((window) => window.pid === pid);
    if (found) return found;
  }
  return null;
};

function nodes(tree, found = []) {
  if (Number.isSafeInteger(tree?.pid)) found.push(tree);
  for (const child of [...(tree?.nodes ?? []), ...(tree?.floating_nodes ?? [])]) nodes(child, found);
  return found;
}

// xdotool and kdotool share a command line. Each entry of searches is one set of search flags to try.
async function withTool(tool, hint, pids, run, searches) {
  try {
    for (const pid of pids) {
      for (const flags of searches) {
        const ids = lines(await run(tool, ["search", ...flags, "--pid", String(pid)], options).catch((error) => {
          if (missing(error)) throw error;
          return { stdout: "" };
        }));
        if (!ids.length) continue;
        await run(tool, ["windowactivate", ids.at(-1)], options);
        return true;
      }
    }
  } catch (error) {
    throw missing(error) ? new Error(hint) : error;
  }
  return false;
}

const RAISE = {
  async hyprland(pids, run) {
    const window = first(pids, JSON.parse((await run("hyprctl", ["clients", "-j"], options)).stdout));
    if (!window) return false;
    // Hyprland 0.55 and later take Lua dispatchers; older releases take the plain form. Both print "ok".
    const lua = await run("hyprctl", ["dispatch", `hl.dsp.focus({ window = "address:${window.address}" })`], options).catch(() => null);
    if (lua?.stdout.trim() === "ok") return true;
    const plain = await run("hyprctl", ["dispatch", "focuswindow", `address:${window.address}`], options);
    return plain.stdout.trim() === "ok";
  },
  async sway(pids, run) {
    const window = first(pids, nodes(JSON.parse((await run("swaymsg", ["-t", "get_tree"], options)).stdout)));
    if (!window) return false;
    await run("swaymsg", [`[con_id=${window.id}] focus`], options);
    return true;
  },
  // Without --all, kdotool matches every window: its other selectors default to an empty pattern.
  kde: (pids, run) => withTool("kdotool", "Install kdotool to raise terminal windows on KDE Plasma.", pids, run, [["--all"]]),
  // --onlyvisible skips a terminal's hidden helper windows, but also a minimized terminal.
  x11: (pids, run) => withTool("xdotool", "Install xdotool to raise terminal windows.", pids, run, [["--onlyvisible"], []]),
  async gnome(pids, run) {
    let listed;
    try {
      listed = await windowCalls(run, `${WINDOW_CALLS}.List`);
    } catch {
      throw new Error(WINDOW_CALLS_HINT);
    }
    const window = first(pids, JSON.parse(listed.stdout.trim()));
    if (!window) return false;
    try {
      await windowCalls(run, `${WINDOW_CALLS}.Activate`, `uint32:${window.id}`);
    } catch {
      throw new Error("The Window Calls extension found the terminal window but failed to raise it. Update the extension.");
    }
    return true;
  },
};

// Whether this desktop can raise windows at all. Only GNOME Wayland needs a check: it depends on an extension.
export async function canRaise(run, env = process.env) {
  const name = desktop(env);
  if (name !== "gnome") return Boolean(name);
  return windowCalls(run, "org.freedesktop.DBus.Introspectable.Introspect").then(({ stdout }) => stdout.includes("Activate"), () => false);
}

// Resolves true when a window was raised and false when none belongs to the PIDs. Rejects with a
// message for the user when the desktop's tool is missing.
export async function raiseWindow(pids, run, env = process.env) {
  const name = desktop(env);
  if (!name || !pids.length) return false;
  return RAISE[name](pids, run);
}
