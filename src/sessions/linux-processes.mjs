// Linux: reads what the plugin needs about a process from /proc, where macOS runs ps.
import { readFile } from "node:fs/promises";

// Unix98 pseudo-terminals (/dev/pts/N) use device majors 136 to 143.
const PTS_MAJOR_FIRST = 136;
const PTS_MAJOR_LAST = 143;
// How far windowOwners walks up the process tree, and how many processes it returns.
const MAX_DEPTH = 16;
const MAX_OWNERS = 4;

// The pts name for a tty_nr from /proc/<pid>/stat, or null when the process has no pseudo-terminal.
export function ptsName(device) {
  const major = (device >> 8) & 0xfff;
  const minor = (device & 0xff) | ((device >> 12) & 0xfff00);
  if (major < PTS_MAJOR_FIRST || major > PTS_MAJOR_LAST) return null;
  return `pts/${(major - PTS_MAJOR_FIRST) * 0x100000 + minor}`;
}

// Parses /proc/<pid>/stat. The command name in field 2 may contain spaces and parentheses, so the
// fields are counted from the last ")". started is the start time in clock ticks after boot.
export function parseStat(text) {
  const fields = text.slice(text.lastIndexOf(")") + 2).trim().split(" ");
  if (fields.length < 20) return null;
  return { parent: Number(fields[1]), tty: ptsName(Number(fields[4])), started: fields[19] };
}

async function readStat(pid) {
  return parseStat(await readFile(`/proc/${pid}/stat`, "utf8"));
}

// The same shape as parseOwner in identify.mjs: { pid, tty, started }, with tty null for a process
// without a terminal, or null when the process is gone.
export async function readLinuxOwner(pid) {
  try {
    const stat = await readStat(pid);
    if (!stat) return null;
    return { pid, tty: stat.tty, started: stat.started };
  } catch {
    // The session may have exited before the hook ran.
    return null;
  }
}

// The environment a process was started with, or null when it can't be read. A tmux client's
// environment names the terminal it runs in.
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

// The processes above a session that have no terminal of their own, nearest first. One of them is
// usually the terminal emulator, and its pid is how the desktop finds the terminal's window.
export async function windowOwners(pid) {
  const owners = [];
  try {
    for (let depth = 0; depth < MAX_DEPTH && pid > 1 && owners.length < MAX_OWNERS; depth++) {
      const stat = await readStat(pid);
      if (!stat) break;
      if (depth > 0 && !stat.tty) owners.push(pid);
      pid = stat.parent;
    }
  } catch {
    // A process in the chain exited.
  }
  return owners;
}
