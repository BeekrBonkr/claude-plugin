import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { createKeys } from "../src/helper/keys.mjs";

function session(id, app = "terminal") {
  return { id, app, owner: { tty: `ttys00${id.at(-1)}` } };
}

// Three sessions on keys 1–3; the second shows lights only, so the joystick skips it.
function setup() {
  const slots = [session("s1"), session("s2", null), session("s3"), null, null, null];
  const items = new Map(slots.filter(Boolean).map((item) => [item.id, item]));
  const sessions = { slots: () => slots, items, selectedId: null };
  const focused = [];
  const opened = [];
  const reports = [];
  const keys = createKeys({
    sessions,
    refresh: () => {},
    report: (message) => reports.push(message),
    onActivity: () => {},
    isStopped: () => false,
    focus: async (target) => {
      focused.push(target.id);
    },
    openNew: async (target) => {
      opened.push(target.id);
    },
  });
  return { keys, sessions, focused, opened, reports };
}

async function press(keys, identifier) {
  keys.handle({ identifier, action: "press" });
  keys.handle({ identifier, action: "release" });
  // Input follows a release with a click for the same press.
  keys.handle({ identifier, action: "click" });
  await delay(5);
}

test("an Agent Key brings its session forward once per press", async () => {
  const { keys, sessions, focused, reports } = setup();
  await press(keys, "claude.agent.3");
  assert.deepEqual(focused, ["s3"]);
  assert.equal(sessions.selectedId, "s3");
  assert.equal(reports.at(-1), "Selected ttys003 in Terminal.");

  // A click without a press, as some keys send, counts too.
  keys.handle({ identifier: "claude.agent.1", action: "click" });
  await delay(5);
  assert.deepEqual(focused, ["s3", "s1"]);

  await press(keys, "claude.agent.5");
  assert.equal(reports.at(-1), "No focusable Claude Code session is available.");
  // Keys outside the Claude layer are ignored.
  await press(keys, "other.key");
  assert.deepEqual(focused, ["s3", "s1"]);
});

test("the joystick wraps through sessions that can be brought forward", async () => {
  const { keys, focused } = setup();
  // With nothing selected, previous goes to the last session and next to the first.
  await press(keys, "claude.session.previous");
  await press(keys, "claude.session.next");
  await press(keys, "claude.session.next");
  assert.deepEqual(focused, ["s3", "s1", "s3"]);
});

test("New Chat opens next to the selected session", async () => {
  const { keys, sessions, opened } = setup();
  await press(keys, "claude.new");
  sessions.selectedId = "s3";
  await press(keys, "claude.new");
  assert.deepEqual(opened, ["s1", "s3"]);
});
