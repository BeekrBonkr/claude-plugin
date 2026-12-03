// Entry point for every Work Louder process. scripts/worklouder runs it with a mode:
//   hook     one Claude Code hook event, then exit                 ./hook/hook.mjs
//   serve    the long-running background helper                    ./helper/helper.mjs
//   other    a command: setup, onboard, status, device, add-layer,
//            port                                                   ./cli/commands.mjs
// Each mode is loaded only when used, so a hook never loads the Input client.

// InputKit needs the stable global WebSocket from Node 22.4. Exit code 3 tells scripts/worklouder to
// try its downloaded Node.js; it must come before a hook reads its input.
function isSupportedNode() {
  const [major, minor] = process.versions.node.split(".").map(Number);
  if (major > 22) return true;
  return major === 22 && minor >= 4;
}

async function run(mode, argument, extra) {
  if (mode === "hook") {
    const { runHook } = await import("./hook/hook.mjs");
    await runHook();
    return;
  }
  if (mode === "serve") {
    const { runHelper } = await import("./helper/helper.mjs");
    // callHelper passes the port it waits on and where it came from.
    await runHelper(argument, extra);
    return;
  }
  const { runCommand } = await import("./cli/commands.mjs");
  await runCommand(mode, argument);
}

try {
  const [mode, argument, extra] = process.argv.slice(2);
  if (!isSupportedNode()) process.exitCode = 3;
  else await run(mode, argument, extra);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
