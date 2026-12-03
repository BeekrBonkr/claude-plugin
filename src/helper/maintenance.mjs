// Runs every few seconds while the helper is up: drops sessions whose process is gone, frees the keys
// of archived Claude Desktop sessions, and stops the helper once nothing has used it for a while.
// The next hook or command starts a new helper.
const CHECK_EVERY = 5000;
const IDLE_LIMIT = 90000;

// lastActivity(): when a hook, command, key or setup request last reached the helper.
// stop(): shuts the helper down.
export function startMaintenance({ sessions, device, lights, lastActivity, stop }) {
  let checkingArchive = false;

  async function releaseArchivedSessions() {
    if (checkingArchive) return;
    checkingArchive = true;
    try {
      if (await sessions.releaseArchived()) lights.refresh();
    } catch {
      // Claude Desktop's session files can be unreadable for a moment; the next check tries again.
    } finally {
      checkingArchive = false;
    }
  }

  function isIdle() {
    if (sessions.items.size) return false;
    // Never stop in the middle of a layer write, a connection attempt or a light update.
    if (device.writing || device.connecting || lights.busy) return false;
    return Date.now() - lastActivity() > IDLE_LIMIT;
  }

  const timer = setInterval(() => {
    if (sessions.prune()) lights.refresh();
    void releaseArchivedSessions();
    if (isIdle()) void stop();
  }, CHECK_EVERY);

  return {
    stop() {
      clearInterval(timer);
    },
  };
}
