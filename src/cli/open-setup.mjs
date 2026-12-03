// Opens the setup page in the browser. The helper creates the page's one-time URL.
import { spawn } from "node:child_process";
import { callHelper } from "../shared/helper-connection.mjs";
import { isDesktop } from "../sessions/identify.mjs";

// The command that opens a URL in the user's default browser.
const OPENERS = { darwin: "/usr/bin/open", linux: "xdg-open" };

export async function openBrowser(url, platform = process.platform) {
  // Tests set this to check the URL without opening a browser.
  if (process.env.WORKLOUDER_NO_OPEN === "1") return;
  const opener = OPENERS[platform];
  if (!opener) throw new Error("Opening setup is currently supported on macOS and Linux.");
  const environment = { ...process.env };
  delete environment.NODE_OPTIONS;
  delete environment.NODE_REPL_EXTERNAL_MODULE;
  await new Promise((resolve, reject) => {
    const child = spawn(opener, [url], { detached: true, stdio: "ignore", env: environment });
    child.once("error", reject);
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
}

// Setup offers the layer for wherever it was opened from: the Claude Code CLI or Claude Desktop.
// Hooks, the setup skill and the onboard command all run inside the session's process tree,
// so they see its environment.
//
// automatic: first-run setup, which the helper opens only once per layer type.
// Returns false when the helper decided not to open it.
export async function openSetup(automatic) {
  let kind = "cli";
  if (isDesktop()) kind = "desktop";
  const result = await callHelper("setup-url", { automatic, kind }, { timeout: 1000 });
  if (!result?.url) return false;
  await openBrowser(result.url);
  return true;
}
