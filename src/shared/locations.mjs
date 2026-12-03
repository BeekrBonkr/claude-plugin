import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";

// Everything the plugin keeps on disk lives in one private folder: Application Support on macOS, the
// XDG data folder on Linux. scripts/state-dir picks the same folder for the shell scripts.
// Tests point WORKLOUDER_STATE_DIR at a temporary folder so they never touch the real one.
export function dataDirectory(env = process.env, platform = process.platform) {
  if (env.WORKLOUDER_STATE_DIR) return resolve(env.WORKLOUDER_STATE_DIR);
  if (platform === "linux") {
    // The XDG Base Directory specification says to ignore a relative XDG_DATA_HOME.
    let data = join(homedir(), ".local", "share");
    if (env.XDG_DATA_HOME && isAbsolute(env.XDG_DATA_HOME)) data = env.XDG_DATA_HOME;
    return resolve(data, "work-louder", "claude-code");
  }
  return resolve(join(homedir(), "Library", "Application Support", "Work Louder", "Claude Code"));
}

export const directory = dataDirectory();

// Pairing credentials, the chosen device, and which layers and first-run setups are done.
export const settingsFile = join(directory, "settings.json");

// Written by the running helper: its pid, the token every command must send, and its port.
export const runtimeFile = join(directory, "runtime.json");

// The user's choice of helper port, written by `scripts/worklouder port`. Kept apart from
// settings.json, which the helper rewrites. Read it through shared/helper-port.mjs.
export const portFile = join(directory, "port.json");

// The helper's default port is derived from the folder path, so every process computes the same one
// without asking. Only one process can bind the port, which also stops a second helper from starting,
// and the OS frees it when the helper dies. port.json can replace it when another app holds it.
export const host = "127.0.0.1";
export const defaultPort = 40000 + createHash("sha256").update(directory).digest().readUInt16BE() % 9000;
export const minimumPort = 1024;
export const maximumPort = 65535;
