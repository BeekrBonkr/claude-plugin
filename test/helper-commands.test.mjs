import assert from "node:assert/strict";
import { test } from "node:test";
import { createCommands } from "../src/helper/commands.mjs";

// A helper whose first-run setup has already been shown for the layer types in `onboarded`.
function setup(onboarded = []) {
  const requested = [];
  const setupServer = {
    createUrl: ({ automatic, kind }) => {
      requested.push({ automatic, kind });
      if (onboarded.includes(kind)) return { url: null };
      return { url: `setup-${kind}` };
    },
  };
  const handleCommand = createCommands({
    sessions: { receive: () => false },
    device: {},
    lights: { refresh: () => {} },
    layers: {},
    setupServer,
    status: () => ({}),
    onActivity: () => {},
    isStopped: () => false,
  });
  return { handleCommand, requested };
}

test("a session's first event carries the first-run setup URL for its layer type", async () => {
  const { handleCommand, requested } = setup();
  const terminalStart = { event: "SessionStart", app: "ghostty" };
  assert.deepEqual(await handleCommand("event", terminalStart), { setupUrl: "setup-cli" });
  // A desktop session's first event is its first prompt; Claude Desktop's spare sessions start without one.
  const desktopStart = { event: "SessionStart", app: "desktop" };
  assert.deepEqual(await handleCommand("event", desktopStart), { setupUrl: null });
  const desktopPrompt = { event: "UserPromptSubmit", app: "desktop" };
  assert.deepEqual(await handleCommand("event", desktopPrompt), { setupUrl: "setup-desktop" });
  assert.deepEqual(requested, [{ automatic: true, kind: "cli" }, { automatic: true, kind: "desktop" }]);
});

test("other events and finished first-run setups carry no URL", async () => {
  const { handleCommand, requested } = setup(["cli"]);
  assert.deepEqual(await handleCommand("event", { event: "Stop", app: "ghostty" }), { setupUrl: null });
  assert.deepEqual(await handleCommand("event", { event: "UserPromptSubmit", app: "ghostty" }), { setupUrl: null });
  assert.deepEqual(requested, []);
  assert.deepEqual(await handleCommand("event", { event: "SessionStart", app: "terminal" }), { setupUrl: null });
  assert.deepEqual(requested, [{ automatic: true, kind: "cli" }]);
});
