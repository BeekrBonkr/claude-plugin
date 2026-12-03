// The connection to the Work Louder Input app: pairing, choosing the device, Agent Key lights,
// adding layers, and the key presses Input reports.
import { randomUUID } from "node:crypto";
import { InputClient } from "@worklouder/input-kit";
import { settingsFile } from "../shared/locations.mjs";
import { readPrivate, writePrivate } from "../shared/private-files.mjs";

const COLORS = { idle: 0xffffff, working: 0x2864ff, waiting: 0xffb020, complete: 0x26cc62, error: 0xff3030 };
const SUPPORTED = new Set(["codex_micro", "creator_micro_v2", "creator_micro_v2_base", "creator_micro_v2_pro"]);
// Input's error when the active layer has no claude.agent.* keys, so their lights can't be set.
const MISSING_KEYS_ERROR = -32009;
const REVOKED_ERROR = -32001;
const RECONNECT_DELAYS = [1000, 2000, 5000, 10000, 30000];
const MISSING_KEYS = "Input could not find the Claude Code Agent Keys. Add the Claude-CLI or Claude-Desktop layer in setup.";
// Setup installs a separate layer for the Claude Code CLI and for Claude Desktop.
export const LAYER_KINDS = ["cli", "desktop"];

function sameTarget(a, b) {
  if (!a || !b) return false;
  if (a.instance !== b.instance || a.revision !== b.revision) return false;
  return a.deviceId === b.deviceId && a.profileIndex === b.profileIndex;
}

// The light for one Agent Key: the session state's colour, and a pulse for the selected session.
function keyLight(slot, selectedId) {
  if (!slot) return { color: 0, brightness: 0, effect: 1 };
  let effect = 1;
  if (slot.id === selectedId) effect = 6;
  return { color: COLORS[slot.state] ?? 0, brightness: 0.8, effect };
}

export class Device {
  settings = {};
  devices = [];
  info = new Map();
  state = "unpaired";
  applied = new Map();
  revision = 0;
  refreshRevision = 0;
  instance = randomUUID();
  // Layer types whose first-run setup this helper has already opened.
  onboardingClaimed = new Set();

  constructor({ onChange, onKey }) {
    this.onChange = onChange;
    this.onKey = onKey;
  }

  async load() {
    this.settings = (await readPrivate(settingsFile)) || {};
    if (this.settings.revoked) this.state = "revoked";
  }

  save(changes) {
    const write = (this.saving ?? Promise.resolve()).then(async () => {
      const next = { ...this.settings, ...changes };
      await writePrivate(settingsFile, next);
      this.settings = next;
    });
    this.saving = write.catch(() => {});
    return write;
  }

  // The device chosen in setup, or the only supported device when there's just one.
  get selected() {
    const serial = this.settings.serial;
    if (serial) return this.devices.find(({ id }) => this.info.get(id)?.serialNumber === serial) ?? null;
    if (this.devices.length === 1) return this.devices[0];
    return null;
  }

  get publicDevices() {
    return this.devices.map(({ id, deviceType }) => ({
      id,
      deviceType,
      name: this.info.get(id)?.deviceStatus?.name?.trim() || null,
    }));
  }

  // The setup page asks Input for permission by itself only the very first time.
  get canAutoPair() {
    if (this.settings.credentials || this.settings.revoked) return false;
    return this.settings.inputAuthorizationAttempted !== true;
  }

  // Setup opens on its own once for each layer type, so a CLI user is offered the desktop layer
  // the first time they use Claude Desktop.
  claimOnboarding(kind) {
    if (this.settings.onboarded?.[kind] || this.onboardingClaimed.has(kind)) return false;
    this.onboardingClaimed.add(kind);
    return true;
  }

  async markOnboardingShown(kind) {
    if (this.settings.onboarded?.[kind]) return;
    const onboarded = { ...this.settings.onboarded, [kind]: true };
    await this.save({ onboarded });
  }

  get layersInstalled() {
    const layers = this.settings.layers ?? {};
    return { cli: layers.cli === true, desktop: layers.desktop === true };
  }

  // Where Add Layer would write: the selected device's active profile. The revision and instance
  // make a target stale once the device, its profile or the helper changes.
  get layerTarget() {
    const deviceId = this.selected?.id;
    const profileIndex = this.info.get(deviceId)?.deviceStatus?.selectedProfileIndex;
    if (this.state !== "connected" || !Number.isSafeInteger(profileIndex) || profileIndex < 0) return null;
    return { deviceId, profileIndex, revision: this.revision, instance: this.instance };
  }

  resetLighting() {
    this.applied.clear();
    this.revision++;
    this.onChange();
  }

  // Reconnects with saved credentials, if there are any and no connection is open or opening.
  connect() {
    if (!this.settings.credentials || this.stopped) return;
    if (this.state === "connected" || this.connecting) return;
    this.open(false).catch(() => {});
  }

  async pair(automatic = false) {
    if (automatic && !this.canAutoPair) return;
    if (this.settings.inputAuthorizationAttempted !== true) {
      await this.save({ inputAuthorizationAttempted: true });
    }
    if (this.settings.credentials) {
      this.connect();
      if (this.connecting) await this.connecting;
    }
    if (this.state === "connected") return;
    await this.open(true);
  }

  open(pairing) {
    if (this.connecting) return this.connecting;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.connecting = this.openSocket(pairing).finally(() => { this.connecting = null; });
    return this.connecting;
  }

  async openSocket(pairing) {
    const input = new InputClient({
      applicationName: "Work Louder for Claude Code",
      port: Number(process.env.WORKLOUDER_INPUT_PORT || 19147),
      requestTimeoutMs: 3000,
    });
    this.input = input;
    this.state = pairing ? "pairing" : "connecting";
    input.on("disconnected", () => {
      if (this.input === input && this.state === "connected") this.disconnected();
    });
    input.on("devicesUpdated", ({ devices }) => {
      if (this.input === input && this.state === "connected") {
        void this.replaceDevices(input, devices).catch((error) => { this.error = error.message; });
      }
    });
    input.on("deviceInfoChanged", ({ deviceId, deviceInfo }) => {
      if (this.input !== input || !this.devices.some(({ id }) => id === deviceId)) return;
      this.info.set(deviceId, deviceInfo);
      this.resetLighting();
    });
    input.on("keyTriggered", (event) => {
      if (this.input !== input || this.state !== "connected") return;
      // Only keys on the device the plugin uses.
      if (this.selected?.id === event.deviceId) this.onKey(event);
    });

    try {
      await input.connect();
      if (pairing) {
        const credentials = await input.requestAuthorization();
        await this.save({ credentials, revoked: false });
      } else {
        await input.authenticate(this.settings.credentials);
      }
      if (this.stopped || !input.connected) throw new Error("Input disconnected.");
      this.state = "connected";
      this.backoff = 0;
      this.error = null;
      const refreshRevision = this.refreshRevision;
      const devices = await input.getDevices();
      if (refreshRevision === this.refreshRevision) await this.replaceDevices(input, devices);
    } catch (error) {
      await input.close().catch(() => {});
      if (!pairing && error.code === REVOKED_ERROR) {
        await this.save({ credentials: undefined, revoked: true });
        this.error = "Input authorization was revoked. Run /worklouder:setup to pair again.";
      } else {
        this.error = error.message;
      }
      this.disconnected();
      throw new Error(this.error, { cause: error });
    }
  }

  get disconnectedState() {
    if (this.settings.credentials) return "disconnected";
    if (this.settings.revoked) return "revoked";
    return "unpaired";
  }

  // Clears the device list and retries with growing delays while credentials are saved.
  disconnected() {
    this.state = this.disconnectedState;
    this.devices = [];
    this.info.clear();
    this.resetLighting();
    if (this.stopped || !this.settings.credentials || this.reconnectTimer) return;
    const step = Math.min(this.backoff ?? 0, RECONNECT_DELAYS.length - 1);
    this.backoff = step + 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, RECONNECT_DELAYS[step]);
  }

  async replaceDevices(input, devices) {
    if (this.input !== input || this.state !== "connected") return;
    const refresh = ++this.refreshRevision;
    this.devices = devices.filter(({ deviceType }) => SUPPORTED.has(deviceType));
    const ready = new Set(this.devices.map(({ id }) => id));
    for (const id of this.info.keys()) if (!ready.has(id)) this.info.delete(id);
    this.resetLighting();
    for (const { id } of this.devices) {
      const previous = this.info.get(id);
      let info;
      try {
        info = await input.getDeviceInfo(id);
      } catch (error) {
        if (this.input === input && refresh === this.refreshRevision) this.error = error.message;
        continue;
      }
      if (this.input !== input || refresh !== this.refreshRevision || this.state !== "connected") return;
      if (this.info.get(id) === previous) this.info.set(id, info);
    }
    this.resetLighting();
  }

  async choose(id) {
    const serial = this.info.get(id)?.serialNumber;
    if (!serial || !this.devices.some((device) => device.id === id)) {
      throw new Error("Choose a ready Micro whose serial number is available.");
    }
    await this.save({ serial });
    this.resetLighting();
  }

  async addLayer(expected, definition, kind) {
    if (!LAYER_KINDS.includes(kind)) throw new Error("Unknown Claude Code layer.");
    const target = this.layerTarget;
    // The page or command confirmed one device and profile; refuse if anything changed since.
    if (!sameTarget(target, expected)) throw new Error("The device or profile changed. Run add-layer again.");
    if (this.writing) throw new Error("A layer installation is already in progress.");
    if (this.error === MISSING_KEYS) this.error = null;
    this.writing = true;
    try {
      const { deviceId, profileIndex } = target;
      const result = await this.input.addLayer({ deviceId, profileIndex, definition });
      if (result?.added === true) {
        const layers = { ...this.settings.layers, [kind]: true };
        await this.save({ layers });
      }
      return result;
    } finally {
      this.writing = false;
      this.resetLighting();
    }
  }

  async render(slots, selectedId) {
    const input = this.input;
    const deviceId = this.selected?.id;
    const revision = this.revision;
    if (this.state !== "connected" || !deviceId || this.writing) return;
    for (let index = 0; index < slots.length; index++) {
      if (this.revision !== revision || this.state !== "connected" || this.writing) return;
      const { color, brightness, effect } = keyLight(slots[index], selectedId);
      const signature = `${color}:${brightness}:${effect}`;
      if (this.applied.get(index) === signature) continue;
      try {
        await input.setKeyLighting({
          deviceId, identifier: `claude.agent.${index + 1}`, isRegex: false, color, brightness, effect, speed: 0.35,
        });
        if (this.revision === revision) {
          this.applied.set(index, signature);
          if (this.error === MISSING_KEYS) this.error = null;
        }
      } catch (error) {
        if (this.revision !== revision) return;
        // Without the layer's keys there's nothing to light; the key counts as done so the
        // remaining keys are still tried.
        if (error.code === MISSING_KEYS_ERROR) {
          this.error = MISSING_KEYS;
          this.applied.set(index, signature);
          continue;
        }
        this.error = error.message;
        return;
      }
    }
  }

  async stop() {
    this.stopped = true;
    clearTimeout(this.reconnectTimer);
    await this.input?.close();
  }
}
