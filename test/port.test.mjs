import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import http from "node:http";
import net from "node:net";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const main = fileURLToPath(new URL("../src/main.mjs", import.meta.url));
let temporary;
let local;
let deadInputPort;

async function freePort() {
  const server = net.createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

function acceptsConnections(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: "127.0.0.1", port });
    socket.once("connect", () => { socket.destroy(); resolve(true); });
    socket.once("error", () => resolve(false));
  });
}

// Runs the same entry point as scripts/worklouder, against the temporary data folder only.
function worklouder(...args) {
  return new Promise((resolve) => {
    execFile(process.execPath, [main, ...args], { env: process.env }, (error, stdout, stderr) => {
      resolve({ code: error?.code ?? 0, stdout, stderr });
    });
  });
}

function stopProcess(pid) {
  try {
    process.kill(pid, "SIGTERM");
  } catch {
    // Already stopped.
  }
}

before(async () => {
  // Never touch the real helper or a real Input app.
  temporary = await mkdtemp(join(tmpdir(), "worklouder-port-test-"));
  process.env.WORKLOUDER_STATE_DIR = temporary;
  deadInputPort = await freePort();
  process.env.WORKLOUDER_INPUT_PORT = String(deadInputPort);
  // Each test file runs in its own process, so these modules see the temporary folder.
  local = {
    ...await import("../src/shared/locations.mjs"),
    ...await import("../src/shared/helper-port.mjs"),
    ...await import("../src/shared/helper-connection.mjs"),
  };
});

after(async () => {
  await rm(temporary, { recursive: true, force: true });
  delete process.env.WORKLOUDER_STATE_DIR;
  delete process.env.WORKLOUDER_INPUT_PORT;
});

test("port.json overrides the hashed default and an invalid file is an error, not a fallback", async () => {
  const { defaultPort, helperAddress, portFile, resetPort, savePort } = local;
  assert.ok(defaultPort >= 40000 && defaultPort < 49000);
  assert.deepEqual(await helperAddress(),
    { port: defaultPort, source: "default", origin: `http://127.0.0.1:${defaultPort}` });

  await savePort(45123);
  assert.deepEqual(JSON.parse(await readFile(portFile, "utf8")), { port: 45123 });
  assert.deepEqual(await helperAddress(),
    { port: 45123, source: "port.json", origin: "http://127.0.0.1:45123" });

  const invalid = [
    ["{ port: 1", /not valid JSON/],
    [JSON.stringify({ port: 80 }), /whole number from 1024 to 65535/],
    [JSON.stringify({ port: 70000 }), /whole number from 1024 to 65535/],
    [JSON.stringify({ port: "45123" }), /whole number from 1024 to 65535/],
    [JSON.stringify({ port: 45123.5 }), /whole number from 1024 to 65535/],
    [JSON.stringify({}), /whole number from 1024 to 65535/],
    ["null", /whole number from 1024 to 65535/],
  ];
  for (const [contents, message] of invalid) {
    await writeFile(portFile, contents, { mode: 0o600 });
    await assert.rejects(helperAddress(), message, contents);
    await assert.rejects(helperAddress(), /\/worklouder:port default/);
  }

  // Same safety rules as the other private files.
  await writeFile(portFile, JSON.stringify({ port: 45123 }));
  await chmod(portFile, 0o666);
  await assert.rejects(helperAddress(), /only you own and can write/);

  await resetPort();
  await resetPort();
  assert.equal((await helperAddress()).source, "default");
  await assert.rejects(savePort(1023), /1024 to 65535/);
});

test("parsePort accepts only whole numbers in range", () => {
  const { parsePort } = local;
  assert.equal(parsePort("1024"), 1024);
  assert.equal(parsePort("65535"), 65535);
  for (const text of ["1023", "65536", "0", "-5", "4e4", "45123.0", "0x1000", "abc", ""]) {
    assert.throws(() => parsePort(text), /from 1024 to 65535/, text);
  }
});

test("the port command shows, saves and resets the override", async () => {
  let result = await worklouder("port");
  assert.equal(result.code, 0);
  assert.equal(result.stdout, `Helper port: ${local.defaultPort} (default)\n`);

  result = await worklouder("port", "45123");
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, "Helper port: 45123 (set in port.json)\n");
  assert.equal((await local.helperAddress()).port, 45123);

  result = await worklouder("port");
  assert.equal(result.stdout, "Helper port: 45123 (set in port.json)\n");

  result = await worklouder("port", "80");
  assert.equal(result.code, 1);
  assert.match(result.stderr, /from 1024 to 65535/);
  assert.equal((await local.helperAddress()).port, 45123);

  // A broken file is reported, and "default" still fixes it.
  await writeFile(local.portFile, "not json", { mode: 0o600 });
  result = await worklouder("port");
  assert.equal(result.code, 1);
  assert.match(result.stderr, /port\.json is invalid/);

  result = await worklouder("port", "default");
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, `Helper port: ${local.defaultPort} (default)\n`);
  assert.equal((await local.helperAddress()).source, "default");
});

test("callHelper names the port when another app holds it", async (t) => {
  const other = net.createServer((socket) => socket.end());
  other.listen(0, "127.0.0.1");
  await once(other, "listening");
  const { port } = other.address();
  t.after(async () => {
    await new Promise((resolve) => other.close(resolve));
    await local.resetPort();
  });

  await local.savePort(port);
  await assert.rejects(local.callHelper("status", null, { startup: 1200 }), (error) => {
    assert.equal(error.message, `Port ${port} is used by another app. `
      + "Choose another with /worklouder:port <number> (or scripts/worklouder port <number>).");
    return true;
  });
});

test("stopHelper leaves alone a process that does not answer as our helper", async (t) => {
  const commands = [];
  const impostor = http.createServer(async (req, res) => {
    const parts = [];
    for await (const part of req) parts.push(part);
    commands.push(JSON.parse(Buffer.concat(parts).toString("utf8")).command);
    res.end(JSON.stringify({ pid: 999999 }));
  });
  impostor.listen(0, "127.0.0.1");
  await once(impostor, "listening");
  const { port } = impostor.address();
  const runtimeFile = join(temporary, "runtime.json");
  t.after(async () => {
    await new Promise((resolve) => impostor.close(resolve));
    await rm(runtimeFile, { force: true });
  });

  await writeFile(runtimeFile, JSON.stringify({ pid: 4242, token: "a".repeat(64), port }), { mode: 0o600 });
  assert.equal(await local.runningHelper(), null);
  assert.deepEqual(commands, ["ping"]);
});

// Starts a stand-in helper that answers ping with its pid. `onStop` is the JavaScript run for any
// other command, with `res` in scope. Returns the child process and its port.
async function startFakeHelper(t, token, onStop) {
  const script = `
    const http = require("node:http");
    const server = http.createServer((req, res) => {
      let body = "";
      req.on("data", (part) => { body += part; });
      req.on("end", () => {
        const { command } = JSON.parse(body);
        res.setHeader("Content-Type", "application/json");
        if (command === "ping") return res.end(JSON.stringify({ pid: process.pid }));
        ${onStop}
      });
    });
    process.on("SIGTERM", () => { server.closeAllConnections(); server.close(); });
    server.listen(0, "127.0.0.1", () => console.log(server.address().port));
  `;
  const { spawn } = await import("node:child_process");
  const child = spawn(process.execPath, ["-e", script], { stdio: ["ignore", "pipe", "inherit"] });
  t.after(() => stopProcess(child.pid));
  const [line] = await once(child.stdout, "data");
  const port = Number(String(line).trim());
  const runtimeFile = join(temporary, "runtime.json");
  t.after(() => rm(runtimeFile, { force: true }));
  await writeFile(runtimeFile, JSON.stringify({ pid: child.pid, token, port }), { mode: 0o600 });
  return { child, port };
}

test("stopHelper stops a helper from before the stop command with SIGTERM", async (t) => {
  // An older helper rejects every command but ping.
  const { child, port } = await startFakeHelper(t, "b".repeat(64),
    'res.writeHead(400).end(JSON.stringify({ error: "Unknown Work Louder command." }));');
  const exited = once(child, "exit");
  const helper = await local.runningHelper();
  assert.deepEqual(helper, { pid: child.pid, token: "b".repeat(64), port });
  await local.stopHelper(helper);
  await exited;
  assert.equal(await acceptsConnections(port), false);
});

test("stopHelper uses SIGTERM when the helper does not answer stop in time", async (t) => {
  // A busy helper: it never answers stop.
  const { child, port } = await startFakeHelper(t, "c".repeat(64), "");
  const exited = once(child, "exit");
  await local.stopHelper(await local.runningHelper());
  await exited;
  assert.equal(await acceptsConnections(port), false);
});

test("the port command refuses a port another app holds and keeps the setting", async (t) => {
  const other = net.createServer((socket) => socket.end());
  other.listen(0, "127.0.0.1");
  await once(other, "listening");
  const { port } = other.address();
  t.after(() => new Promise((resolve) => other.close(resolve)));

  const result = await worklouder("port", String(port));
  assert.equal(result.code, 1);
  assert.match(result.stderr, new RegExp(`Port ${port} is used by another app`));
  assert.equal((await local.helperAddress()).source, "default");
});

test("callHelper reports a helper that is slow to start, not a taken port", async (t) => {
  const port = await freePort();
  t.after(async () => {
    const helper = await local.runningHelper();
    if (helper) await local.stopHelper(helper);
    await local.resetPort();
  });
  await local.savePort(port);
  // No helper binds its port within 20 ms.
  await assert.rejects(local.callHelper("status", null, { startup: 20 }), /still starting/);
  const status = await local.callHelper("status", null, { startup: 3000, timeout: 1000 });
  assert.equal(status.port, port);
});

test("status shows the default port for a helper that does not report one", async (t) => {
  const { printStatus } = await import("../src/cli/print-status.mjs");
  const lines = [];
  t.mock.method(console, "log", (line) => lines.push(line));
  printStatus({
    input: "connected", devices: [], slots: [], layers: {}, node: { version: "v22", path: "node" },
  });
  assert.equal(lines[1], `Helper port: ${local.defaultPort} (default)`);
});

test("changing the port stops the running helper and the next call uses the new port", async (t) => {
  const first = await freePort();
  const second = await freePort();
  const pids = new Set();
  t.after(async () => {
    for (const pid of pids) stopProcess(pid);
    await delay(80);
    await local.resetPort();
  });
  const runtimePid = async () => JSON.parse(await readFile(join(temporary, "runtime.json"), "utf8")).pid;

  await local.savePort(first);
  let status = await local.callHelper("status", null, { startup: 3000, timeout: 1000 });
  pids.add(await runtimePid());
  assert.equal(status.port, first);
  assert.equal(status.portSource, "port.json");

  const result = await worklouder("port", String(second));
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, new RegExp(`Helper port: ${second} \\(set in port.json\\)`));
  assert.match(result.stdout, /Stopped the running helper/);
  assert.equal(await acceptsConnections(first), false);

  status = await local.callHelper("status", null, { startup: 3000, timeout: 1000 });
  pids.add(await runtimePid());
  assert.equal(status.port, second);
  assert.equal(pids.size, 2);
});

test("choosing the port the helper already uses leaves it running", async (t) => {
  const port = await freePort();
  t.after(async () => {
    const helper = await local.runningHelper();
    if (helper) await local.stopHelper(helper);
    await local.resetPort();
  });
  await local.savePort(port);
  await local.callHelper("status", null, { startup: 3000, timeout: 1000 });
  const before = await local.runningHelper();

  const result = await worklouder("port", String(port));
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, `Helper port: ${port} (set in port.json)\n`);
  assert.deepEqual(await local.runningHelper(), before);
});

test("a helper stops by itself once port.json names another port", async (t) => {
  const first = await freePort();
  const second = await freePort();
  t.after(async () => {
    const helper = await local.runningHelper();
    if (helper) await local.stopHelper(helper);
    await local.resetPort();
  });
  await local.savePort(first);
  await local.callHelper("status", null, { startup: 3000, timeout: 1000 });

  // Saved behind the helper's back, as when a hook started it just before a port change.
  await local.savePort(second);
  const result = await worklouder("port");
  assert.equal(result.stdout, `Helper port: ${second} (set in port.json)\n`
    + `The running helper still uses port ${first}. It moves with the next Claude Code event.\n`);

  // Maintenance checks every 5 seconds.
  const deadline = Date.now() + 8000;
  while (await acceptsConnections(first) && Date.now() < deadline) await delay(100);
  assert.equal(await acceptsConnections(first), false);
});
