// Claude Desktop: bringing a Code session forward, starting a new one, and reading the app's own
// session files to learn when a session was archived or deleted.
import { readdir, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { isDesktopId } from "./identify.mjs";

const DESKTOP_BUNDLE = "com.anthropic.claudefordesktop";
const DESKTOP_SESSIONS = join(homedir(), "Library", "Application Support", "Claude", "claude-code-sessions");
const SCRATCH = /\/Library\/Application Support\/Claude\/scratch-workspaces\//;

async function listFolders(path) {
  try {
    const entries = await readdir(path, { withFileTypes: true });
    return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}

// Claude Desktop keeps each Code session in <account>/<organization>/<desktopId>.json.
async function listOrganizationFolders(base) {
  const folders = [];
  for (const account of await listFolders(base)) {
    for (const organization of await listFolders(join(base, account))) {
      folders.push(join(base, account, organization));
    }
  }
  return folders;
}

// Returns the session file's text, or null when no organization folder has it.
async function readDesktopSessionFile(folders, desktopId) {
  for (const folder of folders) {
    try {
      return await readFile(join(folder, `${desktopId}.json`), "utf8");
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  return null;
}

// Reads Claude Desktop's own record of a session. Returns "active", "archived", "missing", or
// "unknown" when the record can't be read right now, for example while the app rewrites it.
// Only "archived" and "missing" free a key, so anything uncertain must be "unknown".
export async function desktopSessionState(desktopId, base = DESKTOP_SESSIONS) {
  if (!isDesktopId(desktopId)) return "unknown";
  let text;
  try {
    const folders = await listOrganizationFolders(base);
    // No session folders at all means the app keeps its records elsewhere now, for example after
    // an update, not that every session was deleted.
    if (!folders.length) return "unknown";
    text = await readDesktopSessionFile(folders, desktopId);
  } catch {
    return "unknown";
  }
  if (text === null) return "missing";
  let record;
  try {
    record = JSON.parse(text);
  } catch {
    return "unknown";
  }
  if (record.isArchived === true) return "archived";
  return "active";
}

// Claude Desktop opens claude://code/ links, but macOS can leave another app in front when the link
// comes from a background process, so the app is activated by bundle ID afterwards.
async function openDesktop(url, action, execute) {
  try {
    await execute("/usr/bin/open", [url], { timeout: 5000 });
    await execute("/usr/bin/open", ["-b", DESKTOP_BUNDLE], { timeout: 5000 });
  } catch (error) {
    throw new Error(`Could not ${action} in Claude Desktop.`, { cause: error });
  }
}

// claude://code/continue isn't in Claude Desktop's published link list; it backs the app's own
// "Continue Last Claude Code Session" menu item. It also resumes a session whose process has stopped,
// so the session's process isn't checked first.
export async function focusDesktopSession(session, execute) {
  if (!isDesktopId(session.desktopId)) throw new Error("That Claude Desktop session has no session ID.");
  const url = `claude://code/continue?session=${encodeURIComponent(session.desktopId)}`;
  await openDesktop(url, "open the Claude Code session", execute);
}

// Sessions started without a project folder run in Claude Desktop's own scratch folder, which a new
// session shouldn't reuse, so New Chat opens the app's new-session page without a folder then.
function newDesktopSessionUrl(cwd) {
  if (!cwd || SCRATCH.test(cwd)) return "claude://code/new";
  return `claude://code/new?folder=${encodeURIComponent(cwd)}`;
}

export async function newDesktopSession(session, execute) {
  await openDesktop(newDesktopSessionUrl(session.cwd), "open a new Claude Code session", execute);
}
