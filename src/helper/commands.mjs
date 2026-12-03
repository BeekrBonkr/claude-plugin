// Answers the commands hooks and the CLI send through callHelper (shared/helper-connection.mjs).
//   event      a hook event for Sessions; the answer carries
//              a setup URL when first-run setup should open   from hook/hook.mjs
//   status     the helper's status                            from /worklouder:status
//   device     choose which device the plugin uses            from scripts/worklouder device <id>
//   add-layer  add the Claude-CLI layer                       from scripts/worklouder add-layer
//   setup-url  a setup page URL                               from /worklouder:setup and onboard
//   stop       shut the helper down                           from scripts/worklouder port
// ("ping" is answered by helper-connection.mjs itself.)

// First-run setup opens on a session's first event. Claude Desktop starts spare sessions when it
// launches, so a desktop session's first event is its first prompt, not SessionStart.
function isFirstEvent(event) {
  if (event?.app === "desktop") return event.event === "UserPromptSubmit";
  return event?.event === "SessionStart";
}

export function createCommands({
  sessions, device, lights, layers, setupServer, status, onActivity, isStopped, stop,
}) {
  return async function handleCommand(command, data) {
    if (isStopped()) throw new Error("The Work Louder helper is shutting down.");
    onActivity();
    switch (command) {
      case "event": {
        if (sessions.receive(data)) lights.refresh();
        if (!isFirstEvent(data)) return { setupUrl: null };
        // Setup offers the layer for wherever the session runs: the Claude Code CLI or Claude Desktop.
        let kind = "cli";
        if (data.app === "desktop") kind = "desktop";
        // null once first-run setup has been shown for that layer type.
        const { url } = setupServer.createUrl({ automatic: true, kind });
        return { setupUrl: url };
      }
      case "status":
        return status();
      case "device":
        await device.choose(data?.id);
        return status();
      case "add-layer":
        // The add-layer command runs in a terminal, so it installs the CLI layer.
        return device.addLayer(data, layers.cli, "cli");
      case "setup-url":
        return setupServer.createUrl({ automatic: data?.automatic, kind: data?.kind });
      case "stop":
        // Answer first, then close, so the caller gets the reply before the port is freed.
        setImmediate(() => void stop());
        return {};
      default:
        throw new Error("Unknown Work Louder command.");
    }
  };
}
