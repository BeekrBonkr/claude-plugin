// The Claude Code hook events the plugin listens to (see hooks/hooks.json), and the state each one
// puts a session in. The state picks the Agent Key's light colour in device/device.mjs.
export const EVENT_STATES = new Map([
  ["SessionStart", "idle"],
  ["UserPromptSubmit", "working"],
  ["PermissionRequest", "waiting"],
  // Only for AskUserQuestion: the hook's matcher limits it, and hookEvent checks it again.
  ["PreToolUse", "waiting"],
  ["PostToolUse", "working"],
  ["PostToolUseFailure", "working"],
  ["Elicitation", "waiting"],
  ["ElicitationResult", "working"],
  ["Stop", "complete"],
  ["StopFailure", "error"],
  ["SessionEnd", "closed"],
]);
