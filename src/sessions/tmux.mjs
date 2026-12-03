// tmux: selecting a session's pane, moving a tmux client to it when no client shows it, and opening
// New Chat in a new tmux window next to it. The tmux commands are the same on every platform; what
// differs is how the terminal around the tmux client is found and brought forward (outerTerminal in
// open-session.mjs).
const OPTIONS = { timeout: 3000 };
const START = "claude";

// Platforms where tmux sessions are tracked. macOS can be added once its outer terminal step exists.
const PLATFORMS = new Set(["linux"]);

// The tmux server and pane a session runs in, from the TMUX and TMUX_PANE variables tmux sets in
// every pane: TMUX is "<socket path>,<server pid>,<session index>".
export function detectTmux(env, platform) {
  if (!PLATFORMS.has(platform)) return null;
  const socket = (env.TMUX ?? "").split(",")[0];
  if (!socket.startsWith("/")) return null;
  if (!/^%[0-9]+$/.test(env.TMUX_PANE ?? "")) return null;
  return { socket, pane: env.TMUX_PANE };
}

function tmux(target, execute, args) {
  return execute("tmux", ["-S", target.socket, ...args], OPTIONS);
}

// Parses `list-clients -F "#{client_activity} #{client_pid} #{session_id} #{client_tty}"`, most recently
// active first.
export function parseClients(stdout) {
  return stdout.split("\n").filter(Boolean).map((line) => {
    const [activity, pid, session, tty] = line.split(" ");
    return { activity: Number(activity), pid: Number(pid), session, tty };
  }).sort((a, b) => b.activity - a.activity);
}

// Selects the session's window and pane, and returns the tmux client that now shows it: { pid, tty }.
// That client runs inside the real terminal. When no client shows the pane's tmux session, the most
// recently active client is moved to it.
export async function selectTmuxPane(target, execute) {
  const session = (await tmux(target, execute, ["display-message", "-p", "-t", target.pane, "#{session_id}"])).stdout.trim();
  const listed = await tmux(target, execute, ["list-clients", "-F", "#{client_activity} #{client_pid} #{session_id} #{client_tty}"]);
  const clients = parseClients(listed.stdout);
  if (!clients.length) throw new Error("No terminal is attached to that tmux session.");
  await tmux(target, execute, ["select-window", "-t", target.pane]);
  await tmux(target, execute, ["select-pane", "-t", target.pane]);
  let client = clients.find((candidate) => candidate.session === session);
  if (!client) {
    [client] = clients;
    await tmux(target, execute, ["switch-client", "-c", client.tty, "-t", session]);
  }
  return client;
}

// New Chat: a new tmux window right after the session's, in its folder, running claude.
export async function openTmuxWindow(target, cwd, execute) {
  const { stdout } = await tmux(target, execute, ["new-window", "-a", "-t", target.pane, "-c", cwd, "-P", "-F", "#{pane_id}"]);
  await tmux(target, execute, ["send-keys", "-t", stdout.trim(), START, "Enter"]);
}
