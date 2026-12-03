import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

// Everything the plugin keeps on disk lives in one private folder.
// Tests point WORKLOUDER_STATE_DIR at a temporary folder so they never touch the real one.
export const directory = resolve(process.env.WORKLOUDER_STATE_DIR
  || join(homedir(), "Library", "Application Support", "Work Louder", "Claude Code"));

// Pairing credentials, the chosen device, and which layers and first-run setups are done.
export const settingsFile = join(directory, "settings.json");

// Written by the running helper: its pid and the token every command must send.
export const runtimeFile = join(directory, "runtime.json");

// The helper's port is derived from the folder path, so every process computes the same one
// without asking. Only one process can bind it, which also stops a second helper from starting,
// and the OS frees it when the helper dies. If another app already holds it, the helper can't start.
export const host = "127.0.0.1";
export const port = 40000 + createHash("sha256").update(directory).digest().readUInt16BE() % 9000;
export const localOrigin = `http://${host}:${port}`;
