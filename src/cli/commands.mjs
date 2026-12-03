// Commands typed by the user or run by a skill: scripts/worklouder <command>. Each one asks the
// helper to do the work and prints the result.
import { createInterface } from "node:readline/promises";
import { callHelper } from "../shared/helper-connection.mjs";
import { openSetup } from "./open-setup.mjs";
import { printStatus } from "./print-status.mjs";

async function confirm(question) {
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await prompt.question(`${question} [y/N] `);
    return /^y(?:es)?$/i.test(answer.trim());
  } finally {
    prompt.close();
  }
}

async function chooseDevice(argument) {
  const id = Number(argument);
  if (!Number.isSafeInteger(id) || id < 1) throw new Error("Supply the device number shown by status.");
  printStatus(await callHelper("device", { id }));
}

// Adds the Claude-CLI layer from the terminal, without the setup page.
async function addLayer() {
  const { layerTarget: target } = await callHelper("status");
  if (!target) throw new Error("Pair with Input and select a ready Micro with an active profile first.");
  if (!process.stdin.isTTY) throw new Error("Run add-layer in Terminal to confirm the profile change.");
  const question = `Add the Claude-CLI layer to device ${target.deviceId}, profile ${target.profileIndex + 1}?`;
  if (!await confirm(question)) return;
  // Input asks the user to approve the change, so this can take a while.
  const result = await callHelper("add-layer", target, { timeout: 130000 });
  if (!result.added) throw new Error("Input did not confirm the layer change. Check Input before retrying.");
  console.log("Layer added. Select Claude-CLI on the device to use it.");
}

export async function runCommand(name, argument) {
  switch (name) {
    // /worklouder:setup
    case "setup":
      await openSetup(false);
      console.log("Work Louder setup opened in your browser.");
      return;
    // scripts/install-node runs this once Node.js is installed, for a first session that started without it.
    case "onboard":
      await openSetup(true);
      return;
    // /worklouder:status
    case "status":
      printStatus(await callHelper("status"));
      return;
    case "device":
      await chooseDevice(argument);
      return;
    case "add-layer":
      await addLayer();
      return;
    default:
      console.log("Usage: worklouder setup | status | device <id> | add-layer");
  }
}
