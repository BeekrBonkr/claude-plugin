// Which port the helper listens on: the default from locations.mjs, or the user's choice in
// port.json. Hooks, commands and the helper all read it here, so the terminal, Claude Desktop and
// the helper agree. The CLI changes it with `scripts/worklouder port`.
import { lstat, unlink } from "node:fs/promises";
import { defaultPort, host, maximumPort, minimumPort, portFile } from "./locations.mjs";
import { prepareDirectory, readPrivate, writePrivate } from "./private-files.mjs";

const RANGE = `from ${minimumPort} to ${maximumPort}`;

export function isValidPort(value) {
  if (!Number.isSafeInteger(value)) return false;
  return value >= minimumPort && value <= maximumPort;
}

// Turns the text typed after "worklouder port" into a port number.
export function parsePort(text) {
  const digitsOnly = /^\d+$/.test(String(text).trim());
  const value = Number(text);
  if (!digitsOnly || !isValidPort(value)) throw new Error(`Choose a port number ${RANGE}.`);
  return value;
}

function invalidPortFile(reason) {
  return new Error(`${portFile} is invalid: ${reason} `
    + "Fix it, choose another port with /worklouder:port <number>, or go back to the default with /worklouder:port default.");
}

async function portFileExists() {
  try {
    await lstat(portFile);
    return true;
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}

async function readPortFile() {
  try {
    return await readPrivate(portFile);
  } catch (error) {
    // A broken or unsafe file must not quietly move the helper back to the default port.
    if (error instanceof SyntaxError) throw invalidPortFile("it is not valid JSON.");
    if (error.message === "Unsafe Work Louder data file.") {
      throw invalidPortFile("it must be a small regular file that only you own and can write.");
    }
    throw error;
  }
}

export function addressFor(port, source) {
  return { port, source, origin: `http://${host}:${port}` };
}

// Returns { port, source, origin }, where source is "default" or "port.json".
// Throws when port.json exists but is invalid.
export async function helperAddress() {
  // Checked on its own because readPrivate() also returns null for a file that contains "null".
  const exists = await portFileExists();
  if (!exists) return addressFor(defaultPort, "default");
  const saved = await readPortFile();
  if (!isValidPort(saved?.port)) throw invalidPortFile(`"port" must be a whole number ${RANGE}.`);
  return addressFor(saved.port, "port.json");
}

export async function savePort(port) {
  if (!isValidPort(port)) throw new Error(`Choose a port number ${RANGE}.`);
  await prepareDirectory();
  await writePrivate(portFile, { port });
}

// Goes back to the default port.
export async function resetPort() {
  try {
    await unlink(portFile);
  } catch (error) {
    // Already on the default.
    if (error.code !== "ENOENT") throw error;
  }
}
