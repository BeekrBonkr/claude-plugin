// Runs every few seconds while the helper is up: drops sessions whose process is gone, frees the keys
// of archived Claude Desktop sessions, and stops the helper once nothing has used it for a while or
// port.json names another port. The next hook or command starts a new helper.
const CHECK_EVERY = 5000;
const IDLE_LIMIT = 90000;

// lastActivity(): when a hook, command, key or setup request last reached the helper.
// portChanged(): resolves to true when port.json names a port other than this helper's.
// stop(): shuts the helper down.
export function startMaintenance({ sessions, device, lights, lastActivity, portChanged, stop }) {
  let checkingArchive = false;
  let checkingPort = false;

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

  // Never stop in the middle of a layer write, a connection attempt or a light update.
  function isBusy() {
    return device.writing || device.connecting || lights.busy;
  }

  function isIdle() {
    if (sessions.items.size || isBusy()) return false;
    return Date.now() - lastActivity() > IDLE_LIMIT;
  }

  async function stopIfPortChanged() {
    if (checkingPort || isBusy()) return;
    checkingPort = true;
    try {
      if (await portChanged()) await stop();
    } finally {
      checkingPort = false;
    }
  }

  const timer = setInterval(() => {
    if (sessions.prune()) lights.refresh();
    void releaseArchivedSessions();
    if (isIdle()) void stop();
    else void stopIfPortChanged();
  }, CHECK_EVERY);

  return {
    stop() {
      clearInterval(timer);
    },
  };
}
