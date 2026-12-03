// The long-running background helper: `node main.mjs serve`. callHelper starts it when none is running,
// and it stops itself when idle. It holds everything that must outlive one hook: the session list,
// the connection to Input, key handling, the setup page and the periodic clean-up.
//
// This file only builds those parts and connects them:
//   sessions      ../sessions/sessions.mjs   which session is on which Agent Key, and its state
//   device        ../device/device.mjs       Input: pairing, lights, layers, key presses
//   lights        ./lights.mjs               redraws the Agent Key lights after a change
//   keys          ./keys.mjs                 what the Claude keys on the device do
//   setupServer   ./setup-server.mjs         the setup page and its API
//   commands      ./commands.mjs             answers hooks and CLI commands
//   maintenance   ./maintenance.mjs          clean-up every few seconds and idle shutdown
import { Device } from "../device/device.mjs";
import { listen } from "../shared/helper-connection.mjs";
import { addressFor, helperAddress, isValidPort } from "../shared/helper-port.mjs";
import { Sessions } from "../sessions/sessions.mjs";
import { createCommands } from "./commands.mjs";
import { createKeys } from "./keys.mjs";
import { createLights } from "./lights.mjs";
import { startMaintenance } from "./maintenance.mjs";
import { loadResources } from "./resources.mjs";
import { createSetupServer } from "./setup-server.mjs";

// The port callHelper waits on, so both sides agree even if port.json changes while the helper starts.
// Without one, as when run by hand, the helper reads port.json itself.
async function chooseAddress(port, source) {
  const requested = Number(port);
  if (!isValidPort(requested)) return helperAddress();
  if (source === "port.json") return addressFor(requested, "port.json");
  return addressFor(requested, "default");
}

export async function runHelper(port, source) {
  // Read once: this helper keeps its port until it stops. Maintenance stops it when port.json changes.
  const address = await chooseAddress(port, source);
  const { setupPage, layers, pluginVersion } = await loadResources();
  let stopped = false;
  let lastActivity = Date.now();
  let lastAction = null;
  const isStopped = () => stopped;
  const onActivity = () => {
    lastActivity = Date.now();
  };

  const sessions = new Sessions();
  // The device is created below; lights only call render once something changes.
  const lights = createLights(() => device.render(sessions.slots(), sessions.selectedId));
  const keys = createKeys({
    sessions,
    refresh: lights.refresh,
    report: (message) => {
      lastAction = message;
    },
    onActivity,
    isStopped,
  });
  const device = new Device({
    onChange: () => {
      keys.reset();
      lights.refresh();
    },
    onKey: keys.handle,
  });
  await device.load();

  // What /worklouder:status and the setup page show.
  const status = () => ({
    port: address.port,
    portSource: address.source,
    input: device.state,
    devices: device.publicDevices,
    selectedDevice: device.selected?.id ?? null,
    layerTarget: device.layerTarget,
    canAutoPair: device.canAutoPair,
    layers: device.layersInstalled,
    pluginVersion,
    node: { version: process.version, path: process.execPath },
    error: device.error ?? null,
    lastAction,
    slots: sessions.status(),
  });

  const setupServer = createSetupServer({
    device, status, layers, setupPage, onActivity, origin: address.origin,
  });
  const handleCommand = createCommands({
    sessions, device, lights, layers, setupServer, status, onActivity, isStopped, stop,
  });
  const server = await listen(address, handleCommand, setupServer.handle);
  // Another helper already holds the port.
  if (!server) return;

  // True once port.json names another port. The helper then stops, so the next event starts one there,
  // and a helper that a hook started just before a port change doesn't linger on the old port.
  async function portChanged() {
    try {
      return (await helperAddress()).port !== address.port;
    } catch {
      // Commands report an invalid port.json. Keep serving until it is fixed.
      return false;
    }
  }

  const maintenance = startMaintenance({
    sessions, device, lights, lastActivity: () => lastActivity, portChanged, stop,
  });

  async function stop() {
    if (stopped) return;
    stopped = true;
    maintenance.stop();
    lights.stop();
    server.close();
    await device.stop().catch(() => {});
  }

  process.on("SIGTERM", () => void stop());
  process.on("SIGINT", () => void stop());
  device.connect();
}
