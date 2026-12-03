// The setup page, served by the helper at http://127.0.0.1:<port>/setup/.
// /worklouder:setup and first-run setup ask the helper for a URL with a one-time token after #.
// The page sends that token with every API request; the token also records which layer the page
// installs, "cli" or "desktop", depending on where setup was opened from.
//
// Routes:
//   GET  /setup/                 the page, app.js and style.css
//   GET  /setup/api/status       device and layer state
//   POST /setup/api/pair         pair with Input
//   POST /setup/api/device       choose which device the plugin uses
//   POST /setup/api/add-layer    add the layer to the device's active profile
import { randomBytes } from "node:crypto";
import { localOrigin } from "../shared/locations.mjs";

// Only the most recent setup pages keep working.
const MAX_SETUP_PAGES = 8;

const SECURITY_HEADERS = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
};

function sendJson(res, code, value) {
  res.writeHead(code, { "Content-Type": "application/json" });
  res.end(JSON.stringify(value));
}

function isJsonPost(req) {
  if (req.method !== "POST") return false;
  return Boolean(req.headers["content-type"]?.startsWith("application/json"));
}

// device: the Device.  status(): the helper's status.  layers: layer definitions by type.
// setupPage: { html, script, style }.  onActivity(): keeps the helper from shutting down.
export function createSetupServer({ device, status, layers, setupPage, onActivity }) {
  // Token → layer type.
  const tokens = new Map();
  const assets = new Map([
    ["/setup/", ["text/html; charset=utf-8", setupPage.html]],
    ["/setup/app.js", ["text/javascript; charset=utf-8", setupPage.script]],
    ["/setup/style.css", ["text/css; charset=utf-8", setupPage.style]],
  ]);

  // Creates a setup URL for the given layer type. First-run setup (automatic) opens once per layer
  // type; after that it returns { url: null }.
  function createUrl({ automatic, kind }) {
    let layerKind = "cli";
    if (kind === "desktop") layerKind = "desktop";
    if (automatic && !device.claimOnboarding(layerKind)) return { url: null };
    const token = randomBytes(32).toString("hex");
    tokens.set(token, layerKind);
    if (tokens.size > MAX_SETUP_PAGES) tokens.delete(tokens.keys().next().value);
    return { url: `${localOrigin}/setup/#${token}` };
  }

  // The layer type the request's token installs, or null for a missing or unknown token.
  function layerKindOf(req) {
    const authorization = req.headers.authorization;
    if (typeof authorization !== "string" || !authorization.startsWith("Bearer ")) return null;
    return tokens.get(authorization.slice("Bearer ".length)) ?? null;
  }

  function pageStatus(kind) {
    return { ...status(), layerKind: kind };
  }

  async function addLayer(target, kind) {
    const result = await device.addLayer(target, layers[kind], kind);
    if (result?.added !== true) throw new Error("Input did not confirm the layer change. Check Input before trying again.");
  }

  // Runs one API request. Returns false for an unknown route.
  async function runApi(path, kind, data) {
    if (path === "/setup/api/pair") await device.pair(data?.automatic === true);
    else if (path === "/setup/api/device") await device.choose(data?.id);
    else if (path === "/setup/api/add-layer") await addLayer(data?.target, kind);
    else return false;
    return true;
  }

  async function handleApi(req, res, path, kind, readJson) {
    onActivity();
    if (req.method === "GET" && path === "/setup/api/status") {
      await device.markOnboardingShown(kind);
      sendJson(res, 200, pageStatus(kind));
      return;
    }
    if (!isJsonPost(req)) {
      sendJson(res, 415, { error: "JSON required." });
      return;
    }
    if (!await runApi(path, kind, await readJson())) {
      sendJson(res, 404, { error: "Unknown setup request." });
      return;
    }
    sendJson(res, 200, pageStatus(kind));
  }

  // Handles every request under /setup. Returns false for any other path.
  async function handle(req, res, { origin, readJson }) {
    const path = new URL(req.url, origin).pathname;
    if (!path.startsWith("/setup")) return false;
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);
    // Only the setup page itself may call the API.
    if (req.headers.origin && req.headers.origin !== origin) {
      sendJson(res, 403, { error: "Local requests only." });
      return true;
    }
    if (req.method === "GET" && path === "/setup") {
      res.writeHead(308, { Location: "/setup/" }).end();
      return true;
    }
    const asset = assets.get(path);
    if (req.method === "GET" && asset) {
      const [contentType, body] = asset;
      res.writeHead(200, { "Content-Type": contentType });
      res.end(body);
      return true;
    }
    const kind = layerKindOf(req);
    if (!path.startsWith("/setup/api/") || !kind) {
      sendJson(res, 401, { error: "Reopen setup from Claude Code." });
      return true;
    }
    await handleApi(req, res, path, kind, readJson);
    return true;
  }

  return { handle, createUrl };
}
