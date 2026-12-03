// Linux: selecting a session's exact tab or split, and opening New Chat next to it, in terminals that
// can be controlled from outside: kitty, WezTerm, Konsole and Ghostty. Each terminal tells the
// session's shell where it is through environment variables, which the hook reads when the session
// sends an event. Raising the terminal's window is a separate step, in windows.mjs.
const OPTIONS = { timeout: 3000 };
const START = "claude";

// GVariant text form of a string, for gdbus.
function gvariantString(value) {
  return `'${value.replace(/[\\']/g, (character) => `\\${character}`)}'`;
}

const DRIVERS = {
  kitty: {
    name: "kitty",
    detect(env) {
      if (!/^[0-9]+$/.test(env.KITTY_WINDOW_ID ?? "")) return null;
      return { window: env.KITTY_WINDOW_ID, socket: env.KITTY_LISTEN_ON || null };
    },
    remote(target, execute, args) {
      if (!target.socket) {
        throw new Error("Set allow_remote_control and listen_on in kitty.conf, then restart kitty, to use Agent Keys with it.");
      }
      return execute("kitty", ["@", "--to", target.socket, ...args], OPTIONS);
    },
    async focus(target, execute) {
      await this.remote(target, execute, ["focus-window", "--match", `id:${target.window}`]);
    },
    async open(target, cwd, execute) {
      // The match puts the tab in the session's own OS window. send-text reads Python escapes, so \r is sent as typed.
      const { stdout } = await this.remote(target, execute,
        ["launch", "--type=tab", "--match", `window_id:${target.window}`, `--cwd=${cwd}`]);
      await this.remote(target, execute, ["send-text", "--match", `id:${stdout.trim()}`, `${START}\\r`]);
    },
  },
  wezterm: {
    name: "WezTerm",
    detect(env) {
      if (!/^[0-9]+$/.test(env.WEZTERM_PANE ?? "")) return null;
      return { pane: env.WEZTERM_PANE, socket: env.WEZTERM_UNIX_SOCKET || null };
    },
    cli(target, execute, args) {
      const env = { ...process.env };
      // The helper outlives the session it started in, so it must name the session's own WezTerm.
      if (target.socket) env.WEZTERM_UNIX_SOCKET = target.socket;
      else delete env.WEZTERM_UNIX_SOCKET;
      return execute("wezterm", ["cli", ...args], { ...OPTIONS, env });
    },
    async focus(target, execute) {
      // Since WezTerm 20230326 this also switches to the pane's tab.
      await this.cli(target, execute, ["activate-pane", "--pane-id", target.pane]);
    },
    async open(target, cwd, execute) {
      const { stdout } = await this.cli(target, execute, ["spawn", "--pane-id", target.pane, "--cwd", cwd]);
      await this.cli(target, execute, ["send-text", "--pane-id", stdout.trim(), "--no-paste", `${START}\r`]);
    },
  },
  konsole: {
    name: "Konsole",
    detect(env) {
      const session = /^\/Sessions\/([0-9]+)$/.exec(env.KONSOLE_DBUS_SESSION ?? "");
      if (!session) return null;
      if (!/^org\.kde\.konsole(-[0-9]+)?$/.test(env.KONSOLE_DBUS_SERVICE ?? "")) return null;
      if (!/^\/Windows\/[0-9]+$/.test(env.KONSOLE_DBUS_WINDOW ?? "")) return null;
      return { service: env.KONSOLE_DBUS_SERVICE, window: env.KONSOLE_DBUS_WINDOW, session: session[1] };
    },
    call(target, execute, path, method, ...args) {
      return execute("dbus-send", ["--session", "--print-reply", `--dest=${target.service}`, path, method, ...args], OPTIONS);
    },
    async focus(target, execute) {
      await this.call(target, execute, target.window, "org.kde.konsole.Window.setCurrentSession", `int32:${target.session}`);
    },
    async open(target, cwd, execute) {
      const { stdout } = await this.call(target, execute, target.window, "org.kde.konsole.Window.newSession", "string:", `string:${cwd}`);
      const session = /int32 ([0-9]+)/.exec(stdout)?.[1];
      if (!session) throw new Error("Konsole did not report the new tab.");
      try {
        await this.call(target, execute, `/Sessions/${session}`, "org.kde.konsole.Session.runCommand", `string:${START}`);
      } catch {
        // Konsole 25.12 and later refuse runCommand unless this setting is on.
        throw new Error("Konsole opened a tab in the project. Start claude there, or turn on \"Enable the security sensitive parts of the DBus API\" in Konsole's settings.");
      }
    },
  },
  // Ghostty's GTK build. Each surface (tab or split) exports its ID to the shell, and Ghostty's
  // GApplication actions take that ID: present-surface selects the tab, focuses the split and presents
  // the window. On macOS Ghostty is reached through AppleScript instead (terminals.mjs).
  "ghostty-gtk": {
    name: "Ghostty",
    detect(env) {
      if (!/^0x(?!0+$)[0-9a-f]{16}$/i.test(env.GHOSTTY_SURFACE_ID ?? "")) return null;
      return { surface: BigInt(env.GHOSTTY_SURFACE_ID).toString() };
    },
    // Ghostty's default application ID. A custom `class` in its config changes it, and then this fails.
    action(execute, name, parameter) {
      return execute("gdbus", ["call", "--session", "--dest", "com.mitchellh.ghostty", "--object-path", "/com/mitchellh/ghostty",
        "--method", "org.gtk.Actions.Activate", name, `[<${parameter}>]`, "{}"], OPTIONS);
    },
    async focus(target, execute) {
      await this.action(execute, "present-surface", `uint64 ${target.surface}`);
    },
    async open(target, cwd, execute) {
      // Ghostty can't type into a new tab, so the tab runs claude through a login shell and keeps that
      // shell when claude exits, which matches what the other terminals leave behind. Ghostty 1.4.0
      // ignores --working-directory here, so the shell also changes to the project itself.
      const shell = process.env.SHELL || "/bin/sh";
      const argv = [`--working-directory=${cwd}`, "-e", shell, "-lic", `cd -- "$1" && ${START}; exec "$0" -l`, shell, cwd];
      await this.action(execute, "new-tab", `(uint64 ${target.surface}, [${argv.map(gvariantString).join(", ")}])`);
    },
  },
};

// The terminal a session runs in, from its environment: { app, target }, or null when it's none of these.
export function detectLinuxTerminal(env) {
  for (const [app, driver] of Object.entries(DRIVERS)) {
    const target = driver.detect(env);
    if (target) return { app, target };
  }
  return null;
}

export function isLinuxTerminal(app) {
  return Object.hasOwn(DRIVERS, app ?? "");
}

export function linuxTerminalName(app) {
  return DRIVERS[app].name;
}

function commandFailure(error, app) {
  if (error.code === "ENOENT") return new Error(`The ${DRIVERS[app].name} command was not found.`);
  return error;
}

export async function focusLinuxTerminal(session, execute) {
  try {
    await DRIVERS[session.app].focus(session.target, execute);
  } catch (error) {
    throw commandFailure(error, session.app);
  }
}

export async function openLinuxTerminal(session, execute) {
  try {
    await DRIVERS[session.app].open(session.target, session.cwd, execute);
  } catch (error) {
    throw commandFailure(error, session.app);
  }
}
