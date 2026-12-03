// The text /worklouder:status prints.
import { defaultPort } from "../shared/locations.mjs";

// Where an Agent Key's session runs.
function describePlace(slot) {
  if (slot.app === "desktop" && slot.stopped) return "Claude Desktop (stopped)";
  if (slot.app === "desktop") return "Claude Desktop";
  if (!slot.app) return `${slot.tty} (lights only)`;
  if (slot.app === "window") return `${slot.tty} (window only)`;
  return slot.tty;
}

function describeLayer(added) {
  if (added) return "added";
  return "not confirmed";
}

// The helper's port and where it comes from. Also used by `scripts/worklouder port`.
export function describePort(port, source) {
  if (source === "port.json") return `${port} (set in port.json)`;
  return `${port} (default)`;
}

// Helpers from before the port command don't report their port, and they always used the default.
function helperPort(status) {
  if (status.port) return describePort(status.port, status.portSource);
  return describePort(defaultPort, "default");
}

export function printStatus(status) {
  console.log(`Input: ${status.input}`);
  console.log(`Helper port: ${helperPort(status)}`);
  for (const { id, deviceType } of status.devices) {
    let selected = "";
    if (id === status.selectedDevice) selected = " (selected)";
    console.log(`  ${id}  ${deviceType}${selected}`);
  }
  if (status.slots.some(Boolean)) {
    console.log("Agent Keys");
    status.slots.forEach((slot, index) => {
      if (slot) console.log(`  ${index + 1}  ${slot.name}  ${slot.state}  ${describePlace(slot)}`);
    });
  }
  if (status.lastAction) console.log(status.lastAction);
  if (status.error) console.log(status.error);
  console.log(`Claude-CLI layer: ${describeLayer(status.layers.cli)}`);
  console.log(`Claude-Desktop layer: ${describeLayer(status.layers.desktop)}`);
  console.log(`Node.js: ${status.node.version} at ${status.node.path}`);
}
