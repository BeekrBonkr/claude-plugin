"use strict";

const $ = (id) => document.getElementById(id);
let token = location.hash.slice(1);
if (token) {
  sessionStorage.setItem("worklouder-setup-token", token);
  history.replaceState(null, "", "/setup/");
} else {
  token = sessionStorage.getItem("worklouder-setup-token");
}

let state;
let busy = false;
let automaticPairStarted = false;
// The helper tells the page which layer it installs: the one for the Claude Code CLI or for Claude Desktop.
const LAYERS = {
  cli: {
    name: "Claude-CLI",
    button: "Install Claude Code CLI layer",
    summary: "The Claude-CLI layer adds six Agent Keys, encoder menu navigation, joystick session switching and scrolling, Review Changes, New Chat, Approve, Decline, model controls, and microphone controls. Your existing layers stay in place.",
    ready: "Start Claude Code normally in Terminal, iTerm2 or Ghostty 1.4 or later. Agent Keys 1–6 follow your open sessions and the joystick moves between them.",
    showStartCommand: true,
  },
  desktop: {
    name: "Claude-Desktop",
    button: "Install Claude Code Desktop layer",
    summary: "The Claude-Desktop layer adds six Agent Keys, encoder navigation, joystick session switching and scrolling, Review Changes, New Chat, Approve, Decline, the model menu, and dictation for Code sessions in the Claude desktop app. Your existing layers stay in place.",
    ready: "Open a Code session in the Claude desktop app. Agent Keys 1–6 follow your sessions there and in the terminal, and the joystick moves between them.",
    showStartCommand: false,
  },
};

function layerFor(status) {
  return LAYERS[status.layerKind] ?? LAYERS.cli;
}

function layerBadge(installed, target) {
  if (installed) return "Added";
  if (target) return "Ready";
  return "Waiting";
}

const labels = {
  connected: "Connected",
  connecting: "Connecting…",
  pairing: "Waiting for approval…",
  unpaired: "Needs pairing",
  disconnected: "Disconnected",
  revoked: "Permission revoked",
};

function say(message, error = false) {
  $(error ? "error" : "message").textContent = message || "";
  $(error ? "error" : "message").hidden = !message;
  if (message) $(error ? "message" : "error").hidden = true;
}

async function api(route, body) {
  const response = await fetch(`api/${route}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      Authorization: `Bearer ${token || ""}`,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "Setup request failed.");
  return result;
}

function deviceName(device) {
  const names = {
    codex_micro: "Codex Micro",
    creator_micro_v2: "Creator Micro V2",
    creator_micro_v2_base: "Creator Micro V2",
    creator_micro_v2_pro: "Creator Micro V2 Pro",
  };
  return device.name || names[device.deviceType] || `Device ${device.id}`;
}

// Names are not unique, so add the device number when two devices share one.
function deviceLabel(device, devices) {
  const name = deviceName(device);
  return devices.some((other) => other.id !== device.id && deviceName(other) === name)
    ? `${name} (device ${device.id})` : name;
}

function render(next) {
  state = next;
  $("version").textContent = next.pluginVersion ? `v${next.pluginVersion}` : "";
  $("connection").textContent = labels[next.input] || next.input;
  $("connection").dataset.state = next.input;
  $("pair").textContent = next.input === "connected" ? "Input connected" : "Pair with Input";
  $("pair").disabled = busy || next.input === "pairing" || next.input === "connecting" || next.input === "connected";
  $("error").textContent = next.error || "";
  $("error").hidden = !next.error;

  const current = $("device").value;
  $("device").replaceChildren(...next.devices.map((device) => {
    const option = document.createElement("option");
    option.value = device.id;
    option.textContent = deviceLabel(device, next.devices);
    option.selected = Number(current || next.selectedDevice) === device.id;
    return option;
  }));
  $("device-row").hidden = next.devices.length < 2;
  $("choose-device").disabled = busy;

  const layer = layerFor(next);
  const installed = next.layers?.[next.layerKind] === true;
  $("layer-summary").textContent = layer.summary;
  $("ready-detail").textContent = layer.ready;
  $("start-command").hidden = !layer.showStartCommand;
  const target = next.layerTarget;
  if (target) {
    const selected = next.devices.find((device) => device.id === target.deviceId);
    let device = `device ${target.deviceId}`;
    if (selected) device = deviceLabel(selected, next.devices);
    $("layer-detail").textContent = `Add the ${layer.name} layer to profile ${target.profileIndex + 1} on ${device}.`;
  } else if (next.input === "connected") {
    $("layer-detail").textContent = "Connect a supported Work Louder device in Input and select the profile you want to use.";
  } else {
    $("layer-detail").textContent = "Connect Input to see the active device profile.";
  }
  $("add-layer").disabled = busy || !target;
  $("add-layer").textContent = installed ? `${layer.button} again` : layer.button;
  $("layer-state").textContent = layerBadge(installed, target);
  $("layer-state").className = `badge ${installed ? "complete" : "muted"}`;
  $("ready-state").textContent = installed ? "Ready" : "After setup";
  $("ready-state").className = `badge ${installed ? "complete" : "muted"}`;
}

async function refresh() {
  const next = await api("status");
  render(next);
  if (!automaticPairStarted && next.canAutoPair) {
    automaticPairStarted = true;
    await pair(true);
  }
}

async function action(callback) {
  if (busy) return;
  busy = true;
  if (state) render(state);
  try {
    await callback();
    await refresh();
  } catch (error) {
    say(error.message, true);
  } finally {
    busy = false;
    if (state) render(state);
  }
}

async function pair(automatic = false) {
  say("Approve Work Louder for Claude Code in Input.");
  const next = await api("pair", { automatic });
  render(next);
  say("Input is connected.");
}

$("pair").onclick = () => action(() => pair(false));
$("choose-device").onclick = () => action(async () => {
  const next = await api("device", { id: Number($("device").value) });
  render(next);
  say("Device selected.");
});
$("add-layer").onclick = () => action(async () => {
  const target = state?.layerTarget;
  if (!target) throw new Error("Input has not reported a ready device profile yet.");
  const { name } = layerFor(state);
  say(`Adding the ${name} layer. Keep Input open.`);
  const next = await api("add-layer", { target });
  render(next);
  say(`${name} layer added. Select it on your device to start using it.`);
});

refresh().catch((error) => say(error.message, true));
setInterval(() => {
  if (!busy) refresh().catch((error) => say(`${error.message} Run /worklouder:setup in Claude Code to reopen setup.`, true));
}, 2000);
