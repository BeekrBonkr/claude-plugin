import { execFile, spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { promisify } from "node:util";

export const run = promisify(execFile);
// macOS names pseudo-terminals ttys007, Linux names them pts/7.
export const TTY = /^(?:ttys[0-9]+|pts\/[0-9]+)$/;

// scripts/state-dir resolves the same folder for the shell launcher.
export function stateDirectory(env = process.env, platform = process.platform) {
  if (env.WORKLOUDER_STATE_DIR) return env.WORKLOUDER_STATE_DIR;
  if (platform === "darwin") return join(homedir(), "Library", "Application Support", "Work Louder", "Claude Code");
  const data = env.XDG_DATA_HOME && isAbsolute(env.XDG_DATA_HOME) ? env.XDG_DATA_HOME : join(homedir(), ".local", "share");
  return join(data, "work-louder", "claude-code");
}

const OPENERS = { darwin: "/usr/bin/open", linux: "xdg-open" };

export async function openUrl(url, platform = process.platform) {
  const opener = OPENERS[platform];
  if (!opener) throw new Error("Opening setup is supported on macOS and Linux.");
  const environment = { ...process.env };
  delete environment.NODE_OPTIONS;
  delete environment.NODE_REPL_EXTERNAL_MODULE;
  await new Promise((resolve, reject) => {
    const child = spawn(opener, [url], { detached: true, stdio: "ignore", env: environment });
    child.once("error", reject);
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
}

// Fields of /proc/<pid>/stat after the command name, which may itself contain spaces and parentheses.
async function procStat(pid) {
  const text = await readFile(`/proc/${pid}/stat`, "utf8");
  const fields = text.slice(text.lastIndexOf(")") + 2).split(" ");
  const device = Number(fields[4]);
  const major = (device >> 8) & 0xfff;
  const minor = (device & 0xff) | ((device >> 12) & 0xfff00);
  // Majors 136 to 143 are Unix98 pseudo-terminals.
  const tty = major >= 136 && major <= 143 ? `pts/${(major - 136) * 0x100000 + minor}` : null;
  return { parent: Number(fields[1]), tty, started: fields[19] };
}

// Identifies a process by PID, terminal and start time, so a reused PID is never mistaken for a session.
export async function readOwner(pid, platform = process.platform) {
  if (!Number.isSafeInteger(pid) || pid < 2) return null;
  try {
    if (platform === "linux") {
      const { tty, started } = await procStat(pid);
      return tty && started ? { pid, tty, started } : null;
    }
    const { stdout } = await run("/bin/ps", ["-p", String(pid), "-o", "tty=,lstart="], {
      env: { ...process.env, LC_ALL: "C" },
      timeout: 400,
    });
    const [tty, ...started] = stdout.trim().split(/\s+/);
    if (TTY.test(tty) && started.length === 5) return { pid, tty, started: started.join(" ") };
  } catch { /* The session may have exited before the hook ran. */ }
  return null;
}

export function sameOwner(a, b) {
  return a?.pid === b.pid && a.tty === b.tty && a.started === b.started;
}

// Linux: the processes above a session that have no terminal of their own. One of them is the terminal
// emulator, whose PID is how a window manager finds its window.
export async function windowOwners(pid) {
  const owners = [];
  try {
    for (let depth = 0; depth < 16 && pid > 1 && owners.length < 4; depth++) {
      const { parent, tty } = await procStat(pid);
      if (depth && !tty) owners.push(pid);
      pid = parent;
    }
  } catch { /* A process in the chain exited. */ }
  return owners;
}

// Linux: the environment a process was started with, or null when it cannot be read.
export async function readEnvironment(pid) {
  try {
    const entries = (await readFile(`/proc/${pid}/environ`, "utf8")).split("\0").filter(Boolean);
    return Object.fromEntries(entries.map((entry) => {
      const split = entry.indexOf("=");
      return [entry.slice(0, split), entry.slice(split + 1)];
    }));
  } catch {
    return null;
  }
}
