// Files the helper loads once at start: the setup page, the two device layers and the plugin version.
import { readFile } from "node:fs/promises";

const root = new URL("../../", import.meta.url);

function readText(path) {
  return readFile(new URL(path, root));
}

async function readJson(path) {
  return JSON.parse(await readFile(new URL(path, root), "utf8"));
}

export async function loadResources() {
  const [html, script, style, cliLayer, desktopLayer, plugin] = await Promise.all([
    readText("resources/setup/index.html"),
    readText("resources/setup/app.js"),
    readText("resources/setup/style.css"),
    readJson("resources/claude-cli-layer.json"),
    readJson("resources/claude-desktop-layer.json"),
    readJson(".claude-plugin/plugin.json"),
  ]);
  return {
    setupPage: { html, script, style },
    // Indexed by layer type: "cli" or "desktop".
    layers: { cli: cliLayer, desktop: desktopLayer },
    pluginVersion: plugin.version,
  };
}
