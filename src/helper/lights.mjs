// Redraws the Agent Key lights after a change. Changes that arrive while a redraw is running lead
// to one more redraw with the latest state, not one per change.
export function createLights(render) {
  let rendering = false;
  let pending = false;
  let stopped = false;

  async function renderUntilCurrent() {
    try {
      while (pending && !stopped) {
        pending = false;
        await render();
      }
    } finally {
      rendering = false;
    }
  }

  function refresh() {
    pending = true;
    if (rendering || stopped) return;
    rendering = true;
    void renderUntilCurrent();
  }

  return {
    refresh,
    // True while lights are being written; the helper doesn't shut down then.
    get busy() {
      return rendering;
    },
    stop() {
      stopped = true;
    },
  };
}
