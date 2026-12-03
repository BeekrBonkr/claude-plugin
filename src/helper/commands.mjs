// Answers the commands hooks and the CLI send through callHelper (shared/helper-connection.mjs).
//   event      a hook event for Sessions                      from hook/hook.mjs
//   status     the helper's status                            from /worklouder:status
//   device     choose which device the plugin uses            from scripts/worklouder device <id>
//   add-layer  add the Claude-CLI layer                       from scripts/worklouder add-layer
//   setup-url  a setup page URL                               from /worklouder:setup and first-run setup
// ("ping" is answered by helper-connection.mjs itself.)
export function createCommands({ sessions, device, lights, layers, setupServer, status, onActivity, isStopped }) {
  return async function handleCommand(command, data) {
    if (isStopped()) throw new Error("The Work Louder helper is shutting down.");
    onActivity();
    switch (command) {
      case "event":
        if (sessions.receive(data)) lights.refresh();
        return {};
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
      default:
        throw new Error("Unknown Work Louder command.");
    }
  };
}
