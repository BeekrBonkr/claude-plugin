import { APPS, focusTab, openTab, TERM_PROGRAMS } from "./applescript.mjs";
import { readEnvironment, readOwner, run, sameOwner, windowOwners } from "./platform.mjs";
import { raiseWindow } from "./windows.mjs";

const options = { timeout: 3000 };
const START = "claude";

// Each driver finds its terminal in a session's environment, then selects that session's tab or pane
// or opens a new one next to it. They work wherever the terminal runs; raising the terminal's window is
// a separate step, in windows.mjs.
const DRIVERS = {
  kitty: {
    name: "kitty",
    detect: (env) => (/^[0-9]+$/.test(env.KITTY_WINDOW_ID ?? "")
      ? { window: env.KITTY_WINDOW_ID, socket: env.KITTY_LISTEN_ON || null } : null),
    remote(target, execute, args) {
      if (!target.socket) {
        throw new Error("Set allow_remote_control and listen_on in kitty.conf, then restart kitty, to use Agent Keys with it.");
      }
      return execute("kitty", ["@", "--to", target.socket, ...args], options);
    },
    async focus(target, execute) {
      await this.remote(target, execute, ["focus-window", "--match", `id:${target.window}`]);
    },
    async open(target, cwd, execute) {
      // The match puts the tab in the session's own OS window. send-text reads Python escapes, so \r is sent as typed.
      const { stdout } = await this.remote(target, execute, ["launch", "--type=tab", "--match", `window_id:${target.window}`, `--cwd=${cwd}`]);
      await this.remote(target, execute, ["send-text", "--match", `id:${stdout.trim()}`, `${START}\\r`]);
    },
  },
  wezterm: {
    name: "WezTerm",
    detect: (env) => (/^[0-9]+$/.test(env.WEZTERM_PANE ?? "")
      ? { pane: env.WEZTERM_PANE, socket: env.WEZTERM_UNIX_SOCKET || null } : null),
    cli(target, execute, args) {
      const env = { ...process.env };
      // The helper outlives the session it started in, so it must name the session's own WezTerm.
      if (target.socket) env.WEZTERM_UNIX_SOCKET = target.socket;
      else delete env.WEZTERM_UNIX_SOCKET;
      return execute("wezterm", ["cli", ...args], { ...options, env });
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
      if (!session || !/^org\.kde\.konsole(-[0-9]+)?$/.test(env.KONSOLE_DBUS_SERVICE ?? "")
        || !/^\/Windows\/[0-9]+$/.test(env.KONSOLE_DBUS_WINDOW ?? "")) return null;
      return { service: env.KONSOLE_DBUS_SERVICE, window: env.KONSOLE_DBUS_WINDOW, session: session[1] };
    },
    call: (target, execute, path, method, ...args) => execute("dbus-send",
      ["--session", "--print-reply", `--dest=${target.service}`, path, method, ...args], options),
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
};

const TMUX = {
  detect(env) {
    const socket = (env.TMUX ?? "").split(",")[0];
    return socket.startsWith("/") && /^%[0-9]+$/.test(env.TMUX_PANE ?? "") ? { socket, pane: env.TMUX_PANE } : null;
  },
  command: (mux, execute, args) => execute("tmux", ["-S", mux.socket, ...args], options),
  // Selects the pane and returns the tmux client that now shows it, which runs in the real terminal.
  async focus(mux, execute) {
    const session = (await this.command(mux, execute, ["display-message", "-p", "-t", mux.pane, "#{session_id}"])).stdout.trim();
    const listed = await this.command(mux, execute, ["list-clients", "-F", "#{client_activity} #{client_pid} #{session_id} #{client_tty}"]);
    const clients = listed.stdout.split("\n").filter(Boolean).map((line) => {
      const [activity, pid, attached, tty] = line.split(" ");
      return { activity: Number(activity), pid: Number(pid), session: attached, tty };
    }).sort((a, b) => b.activity - a.activity);
    if (!clients.length) throw new Error("No terminal is attached to that tmux session.");
    await this.command(mux, execute, ["select-window", "-t", mux.pane]);
    await this.command(mux, execute, ["select-pane", "-t", mux.pane]);
    let client = clients.find((candidate) => candidate.session === session);
    if (!client) {
      [client] = clients;
      await this.command(mux, execute, ["switch-client", "-c", client.tty, "-t", session]);
    }
    return client;
  },
  async open(mux, cwd, execute) {
    const { stdout } = await this.command(mux, execute, ["new-window", "-a", "-t", mux.pane, "-c", cwd, "-P", "-F", "#{pane_id}"]);
    await this.command(mux, execute, ["send-keys", "-t", stdout.trim(), START, "Enter"]);
  },
};

function terminal(env, platform) {
  if (platform === "darwin" && TERM_PROGRAMS.has(env.TERM_PROGRAM)) return { terminal: TERM_PROGRAMS.get(env.TERM_PROGRAM), target: null };
  for (const [key, driver] of Object.entries(DRIVERS)) {
    const target = driver.detect(env);
    if (target) return { terminal: key, target };
  }
  return { terminal: null, target: null };
}

// Where a session runs, read from its environment when it starts. Inside tmux the environment still
// describes the terminal tmux was first started in, so the terminal is looked up when a key is pressed.
export function locate(env = process.env, platform = process.platform) {
  const mux = env.STY ? null : TMUX.detect(env);
  if (mux || env.TMUX || env.STY) return { terminal: null, target: null, mux };
  return { ...terminal(env, platform), mux: null };
}

// "exact" selects the session's own tab or pane, "window" can only raise its terminal's window.
export function reach(session, platform = process.platform, windows = false) {
  if (session?.mux || APPS[session?.terminal] || DRIVERS[session?.terminal]) return "exact";
  return platform === "linux" && windows ? "window" : null;
}

const label = (key) => APPS[key] ?? DRIVERS[key]?.name;

export async function focusSession(session, ownerLookup = readOwner, execute = run, platform = process.platform, env = process.env) {
  if (!session?.mux && !label(session?.terminal) && platform !== "linux") {
    throw new Error("This session is outside the supported terminals, or uses GNU screen.");
  }
  if (!sameOwner(await ownerLookup(session.owner.pid), session.owner)) {
    throw new Error("That Claude Code session has closed.");
  }
  if (APPS[session.terminal]) {
    await focusTab(session.terminal, session.owner.tty, execute);
    return `Selected ${session.owner.tty} in ${APPS[session.terminal]}.`;
  }

  let { terminal: key, target } = session;
  let anchor = session.owner.pid;
  const selected = [];
  const notes = [];
  if (session.mux) {
    const client = await TMUX.focus(session.mux, execute);
    selected.push("tmux");
    anchor = client.pid;
    const outer = platform === "linux" ? await readEnvironment(client.pid) : null;
    ({ terminal: key, target } = outer ? terminal(outer, platform) : { terminal: null, target: null });
  }
  if (DRIVERS[key]) {
    try {
      await DRIVERS[key].focus(target, execute);
      selected.push(DRIVERS[key].name);
    } catch (error) {
      notes.push(error.code === "ENOENT" ? `The ${DRIVERS[key].name} command was not found.` : error.message);
    }
  }
  let raised = false;
  if (platform === "linux") {
    try {
      raised = await raiseWindow(await windowOwners(anchor), execute, env);
      if (!raised) notes.push("Its terminal window could not be raised on this desktop.");
    } catch (error) {
      notes.push(error.message);
    }
  }
  if (!selected.length && !raised) throw new Error(notes[0] ?? "Could not find the session's terminal window.");
  const done = selected.length ? `Selected ${session.owner.tty} in ${selected.join(" and ")}.` : `Raised the window for ${session.owner.tty}.`;
  return [done, ...notes].join(" ");
}

export async function newSession(session, ownerLookup = readOwner, execute = run) {
  const driver = session?.mux ? TMUX : DRIVERS[session?.terminal];
  const supported = driver || APPS[session?.terminal];
  if (!supported || !session.cwd || !sameOwner(await ownerLookup(session.owner.pid), session.owner)) {
    throw new Error("Select an active Claude Code session in a supported terminal or tmux first.");
  }
  if (!driver) return openTab(session.terminal, session.owner.tty, session.cwd, execute);
  try {
    await driver.open(session.mux ?? session.target, session.cwd, execute);
  } catch (error) {
    if (error.code === "ENOENT") throw new Error(`The ${driver.name ?? "tmux"} command was not found.`);
    throw error;
  }
}
