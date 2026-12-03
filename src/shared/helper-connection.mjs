// How short-lived processes (hooks and commands) talk to the long-running helper.
// The helper serves HTTP on 127.0.0.1 at the port from locations.mjs. Commands are POST / with
// the token from runtime.json; the setup page uses its own routes under /setup.
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import http from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { host, localOrigin, port, runtimeFile } from "./locations.mjs";
import { prepareDirectory, readPrivate, writePrivate } from "./private-files.mjs";

const MAX_MESSAGE_SIZE = 32768;
const PING_TIMEOUT = 180;
const RETRY_EVERY = 40;

async function readBody(stream) {
  const parts = [];
  let size = 0;
  for await (const part of stream) {
    size += part.length;
    if (size > MAX_MESSAGE_SIZE) throw new Error("Work Louder message is too large.");
    parts.push(part);
  }
  return JSON.parse(Buffer.concat(parts).toString("utf8"));
}

function sendJson(res, code, value) {
  res.setHeader("Content-Type", "application/json");
  res.writeHead(code).end(JSON.stringify(value));
}

function request(token, command, data, timeout) {
  return new Promise((resolveRequest, reject) => {
    const body = JSON.stringify({ command, data });
    const req = http.request({
      hostname: host, port, method: "POST", path: "/", agent: false,
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(body),
      },
    }, (response) => {
      readBody(response).then((value) => {
        if (response.statusCode === 200) {
          resolveRequest(value);
          return;
        }
        const error = new Error(value.error || "Work Louder request failed.");
        error.status = response.statusCode;
        reject(error);
      }, reject);
    });
    const timer = setTimeout(() => req.destroy(new Error("Work Louder helper did not respond in time.")), timeout);
    req.once("close", () => clearTimeout(timer));
    req.on("error", reject);
    req.end(body);
  });
}

function isValidRuntime(runtime) {
  if (!/^[a-f0-9]{64}$/.test(runtime?.token)) return false;
  return Number.isSafeInteger(runtime.pid) && runtime.pid > 1;
}

// Returns the runtime record of a helper that answers, or null. The ping must return the pid in
// runtime.json, so a file left behind by a helper that died doesn't count.
async function findRunningHelper() {
  const runtime = await readPrivate(runtimeFile);
  if (!isValidRuntime(runtime)) return null;
  const health = await request(runtime.token, "ping", null, PING_TIMEOUT).catch(() => null);
  if (health?.pid !== runtime.pid) return null;
  return runtime;
}

// Starts `node main.mjs serve` detached, so the helper outlives the hook or command that started it.
function startHelper() {
  const main = fileURLToPath(new URL("../main.mjs", import.meta.url));
  const child = spawn(process.execPath, [main, "serve"], {
    detached: true, stdio: "ignore", env: { ...process.env, NODE_OPTIONS: "" },
  });
  child.on("error", () => {});
  child.unref();
}

// Sends one command to the helper and returns its answer. Starts the helper when none is running,
// unless `start` is false, and then returns null instead.
//   startup  how long to keep trying to reach or start the helper
//   timeout  how long the command itself may take
export async function callHelper(command, data, { startup = 1500, timeout = 800, start = true } = {}) {
  await prepareDirectory();
  const deadline = Date.now() + startup;
  let started = false;
  do {
    const helper = await findRunningHelper();
    // Sent once, outside the retry loop: a command may have taken effect even if its answer was lost.
    if (helper) return request(helper.token, command, data, timeout);
    if (!start) return null;
    if (!started) {
      startHelper();
      started = true;
    }
    await delay(RETRY_EVERY);
  } while (Date.now() < deadline);
  throw new Error("Could not start the local Work Louder helper.");
}

// The helper side. `handleCommand(command, data)` answers commands; `handleWebRequest` gets every
// other request and returns false when it doesn't handle it. Returns null when another helper
// already holds the port.
export async function listen(handleCommand, handleWebRequest) {
  await prepareDirectory();
  const token = randomBytes(32).toString("hex");

  async function handleWeb(req, res) {
    try {
      const handled = await handleWebRequest(req, res, { origin: localOrigin, readJson: () => readBody(req) });
      if (!handled) sendJson(res, 404, { error: "Not found." });
    } catch (error) {
      if (res.headersSent) res.end();
      else sendJson(res, 400, { error: error.message });
    }
  }

  async function handleCommandRequest(req, res) {
    // A browser always sends Origin, so a web page can't send commands even if it guessed the token.
    if (req.headers.origin || req.headers.authorization !== `Bearer ${token}`) {
      sendJson(res, 403, { error: "Forbidden." });
      return;
    }
    try {
      const { command, data } = await readBody(req);
      let value;
      if (command === "ping") value = { pid: process.pid };
      else value = await handleCommand(command, data);
      sendJson(res, 200, value);
    } catch (error) {
      sendJson(res, 400, { error: error.message });
    }
  }

  const server = http.createServer({ requestTimeout: 5000 }, (req, res) => {
    // Rejects requests addressed to another host name, such as from a DNS rebinding page.
    if (req.headers.host !== `${host}:${port}`) {
      sendJson(res, 403, { error: "Forbidden." });
      return;
    }
    if (req.method === "POST" && req.url === "/") void handleCommandRequest(req, res);
    else void handleWeb(req, res);
  });
  server.keepAliveTimeout = 1000;

  try {
    await new Promise((ready, reject) => server.once("error", reject).listen(port, host, ready));
    // Binding happens first. Only the process that got the port publishes its token.
    await writePrivate(runtimeFile, { pid: process.pid, token });
  } catch (error) {
    server.close();
    if (error.code === "EADDRINUSE") return null;
    throw error;
  }
  return server;
}
