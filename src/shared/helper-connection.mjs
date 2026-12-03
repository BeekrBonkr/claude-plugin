// How short-lived processes (hooks and commands) talk to the long-running helper.
// The helper serves HTTP on 127.0.0.1 at the port from helper-port.mjs. Commands are POST / with
// the token from runtime.json; the setup page uses its own routes under /setup.
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import http from "node:http";
import net from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { helperAddress, isValidPort } from "./helper-port.mjs";
import { defaultPort, host, runtimeFile } from "./locations.mjs";
import { prepareDirectory, readPrivate, writePrivate } from "./private-files.mjs";

const MAX_MESSAGE_SIZE = 32768;
const PING_TIMEOUT = 180;
const RETRY_EVERY = 40;
const CONNECT_TIMEOUT = 300;
const STOP_REQUEST_TIMEOUT = 800;
const STOP_TIMEOUT = 2000;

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

function request(port, token, command, data, timeout) {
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

// Returns the runtime record of a helper that answers on `port`, or null. The ping must return the
// pid in runtime.json, so a file left behind by a helper that died doesn't count.
async function findRunningHelper(port) {
  const runtime = await readPrivate(runtimeFile);
  if (!isValidRuntime(runtime)) return null;
  const health = await request(port, runtime.token, "ping", null, PING_TIMEOUT).catch(() => null);
  if (health?.pid !== runtime.pid) return null;
  return runtime;
}

// True when something accepts TCP connections on the port.
function acceptsConnections(port) {
  return new Promise((resolveCheck) => {
    const socket = net.connect({ host, port });
    const finish = (open) => {
      socket.destroy();
      resolveCheck(open);
    };
    socket.setTimeout(CONNECT_TIMEOUT, () => finish(false));
    socket.once("connect", () => finish(true));
    socket.once("error", () => finish(false));
  });
}

function portTakenError(port) {
  return new Error(`Port ${port} is used by another app. `
    + "Choose another with /worklouder:port <number> (or scripts/worklouder port <number>).");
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
  const { port } = await helperAddress();
  const deadline = Date.now() + startup;
  let started = false;
  do {
    const helper = await findRunningHelper(port);
    // Sent once, outside the retry loop: a command may have taken effect even if its answer was lost.
    if (helper) return request(port, helper.token, command, data, timeout);
    if (!start) return null;
    if (!started) {
      startHelper();
      started = true;
    }
    await delay(RETRY_EVERY);
  } while (Date.now() < deadline);
  // Our helper never answered. If something still holds the port, it isn't ours: the helper we
  // started exited on EADDRINUSE, and the user has to choose another port.
  if (await acceptsConnections(port)) throw portTakenError(port);
  throw new Error("Could not start the local Work Louder helper.");
}

// Helpers from before the port command don't know "stop" and answer it with an error. They shut
// down cleanly on SIGTERM, and the ping in findRunningHelper() has already shown that this pid is
// our helper, so the signal can't reach another process.
async function askToStop(port, helper) {
  try {
    await request(port, helper.token, "stop", null, STOP_REQUEST_TIMEOUT);
  } catch (error) {
    // No status means no answer at all, which isn't the old-helper case.
    if (!error.status) throw error;
    process.kill(helper.pid, "SIGTERM");
  }
}

// Stops the running helper, so the next call starts one on the port now in port.json. Returns
// false when no helper answers. Only a process that answers the ping with the token and pid from
// runtime.json is asked to stop.
export async function stopHelper() {
  const runtime = await readPrivate(runtimeFile);
  // runtime.json records the port the helper bound, which may differ from port.json by now.
  // Helpers from before port.json existed didn't record it and always used the default.
  let port = defaultPort;
  if (isValidPort(runtime?.port)) port = runtime.port;
  const helper = await findRunningHelper(port);
  if (!helper) return false;
  await askToStop(port, helper);
  const deadline = Date.now() + STOP_TIMEOUT;
  while (Date.now() < deadline) {
    if (!await acceptsConnections(port)) return true;
    await delay(RETRY_EVERY);
  }
  throw new Error(`The Work Louder helper (pid ${helper.pid}) did not stop. Quit it and try again.`);
}

// The helper side. `address` comes from helperAddress(). `handleCommand(command, data)` answers
// commands; `handleWebRequest` gets every other request and returns false when it doesn't handle
// it. Returns null when another process already holds the port.
export async function listen(address, handleCommand, handleWebRequest) {
  await prepareDirectory();
  const { port, origin } = address;
  const token = randomBytes(32).toString("hex");

  async function handleWeb(req, res) {
    try {
      const handled = await handleWebRequest(req, res, { origin, readJson: () => readBody(req) });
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
    // The port is recorded so stopHelper() can find this helper after port.json changes.
    await writePrivate(runtimeFile, { pid: process.pid, token, port });
  } catch (error) {
    server.close();
    if (error.code === "EADDRINUSE") return null;
    throw error;
  }
  return server;
}
