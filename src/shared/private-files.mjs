import { randomBytes } from "node:crypto";
import { chmod, lstat, mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { directory } from "./locations.mjs";

const MAX_FILE_SIZE = 32768;

// The data folder holds Input credentials and the helper's token, so only this user may read it.
export async function prepareDirectory() {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const stat = await lstat(directory);
  if (!stat.isDirectory() || stat.uid !== process.getuid()) throw new Error("Unsafe Work Louder data directory.");
  if ((stat.mode & 0o777) !== 0o700) await chmod(directory, 0o700);
}

function isSafeFile(stat) {
  if (!stat.isFile()) return false;
  if (stat.uid !== process.getuid()) return false;
  // No access for group or others.
  if (stat.mode & 0o077) return false;
  return stat.size <= MAX_FILE_SIZE;
}

// Returns the file's JSON, or null when it doesn't exist.
export async function readPrivate(path) {
  try {
    const stat = await lstat(path);
    if (!isSafeFile(stat)) throw new Error("Unsafe Work Louder data file.");
    return JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

// Writes to a temporary file first and renames it, so readers never see half a file.
export async function writePrivate(path, value) {
  const temporary = `${path}.${randomBytes(12).toString("hex")}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify(value), { mode: 0o600, flag: "wx" });
    await rename(temporary, path);
  } finally {
    await unlink(temporary).catch(() => {});
  }
}
