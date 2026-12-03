# Architecture

Work Louder for Claude Code connects Claude Code sessions to a Work Louder device through the Work
Louder Input app. Each Agent Key shows one session's state and brings it forward when pressed.

## Processes

Three kinds of process run the same entry point, `src/main.mjs`, through `scripts/worklouder`:

| Process | Started by | Lives | Code |
|---|---|---|---|
| **Hook** | Claude Code, on every event in `hooks/hooks.json` | One event, then exits | `src/hook/` |
| **Command** | You, or a skill: `/worklouder:setup`, `/worklouder:status`, `scripts/worklouder …` | One command, then exits | `src/cli/` |
| **Helper** | The first hook or command that finds no helper running | Until idle for 90 s, or until `port.json` names another port | `src/helper/` |

Hooks and commands only report and ask. The helper keeps all state, talks to Input, and acts on key
presses. There is never more than one helper.

The helper stops itself when idle only when no session holds a key. It also stops, sessions or not,
within 5 s of `port.json` naming another port, and the next event starts a helper there. A stopped Claude Desktop session keeps its key
until it is archived or deleted, so the helper keeps running after Claude Desktop quits: the key must keep
its light and reopen the session when pressed.

```
 Claude Code (terminal or Claude Desktop)
        │ hook event (stdin JSON + environment)
        ▼
 ┌──────────────┐  callHelper("event")   ┌──────────────────────────────┐  WebSocket   ┌───────────┐
 │ hook process │ ─────────────────────► │            helper            │ ◄──────────► │ Input app │ ◄─► device
 └──────────────┘    HTTP on 127.0.0.1   │ sessions · lights · keys     │              └───────────┘
 ┌──────────────┐  callHelper("status") │ setup server · maintenance   │
 │ command      │ ─────────────────────► │                              │ ── AppleScript ──► Terminal / iTerm2 / Ghostty
 └──────────────┘                        │                              │ ── claude:// ────► Claude Desktop
                                         │                              │ ── desktop tool ─► terminal window (Linux)
 ┌──────────────┐  /setup/api/*          │                              │
 │ setup page   │ ─────────────────────► │                              │
 │ (browser)    │   token from the URL   └──────────────────────────────┘
 └──────────────┘
```

## How a process starts

The JavaScript never calls the shell scripts. Claude Code runs the shell script, and the script picks a
Node.js and runs `src/main.mjs` with it. A script has to come first because `main.mjs` can't choose
the Node.js it is already running on.

| Process | Chain |
|---|---|
| Hook | Claude Code → `hooks/hooks.json` → `scripts/worklouder hook` → `src/main.mjs hook` → `src/hook/hook.mjs` |
| Skill command | `/worklouder:setup`, `/worklouder:status` or `/worklouder:port` → `skills/*/SKILL.md` → `scripts/worklouder setup` (or `status`, `port`) → `src/main.mjs` → `src/cli/commands.mjs` |
| Terminal command | You → `scripts/worklouder device 2` (or `add-layer`) → `src/main.mjs` → `src/cli/commands.mjs` |
| Helper | `callHelper()` in `src/shared/helper-connection.mjs` → `node src/main.mjs serve` → `src/helper/helper.mjs` |

The helper skips `scripts/worklouder`: it is started with the same Node.js as the hook or command that
started it, which the script has already checked.

### Choosing Node.js (`scripts/worklouder`)

1. It reads the pinned version from `scripts/node-runtime`, a settings file both scripts load with `.`.
2. It tries `WORKLOUDER_NODE_PATH` or `node` on PATH, then the plugin's own copy in
   `<data folder>/runtime/v<version>/bin/node`. `src/main.mjs` exits with code 3 on Node.js older than
   22.4, before reading any input, and the script then tries the next one.
3. If neither works, it starts `scripts/install-node` in the background:
   - a hook exits at once, so Claude Code never waits, and that event is lost;
   - a command says Node.js is downloading and to try again in a minute.

### Downloading Node.js (`scripts/install-node`)

1. It exits if the pinned version is already installed.
2. It takes a `runtime/.lock` folder so only one download runs. A lock older than 15 minutes was left by a
   download that died, and is replaced.
3. After a failure, hooks wait an hour before trying again (`runtime/.failed`); commands pass `--now`.
4. It downloads the build for the hardware from nodejs.org (`darwin-*` on macOS, `linux-*` on Linux),
   checks its SHA-256 (`shasum` on macOS, `sha256sum` on Linux), extracts `bin/node`, and checks that it runs.
5. It installs it, removes older versions, and runs `src/main.mjs onboard` with it to open first-run
   setup, because the session that needed it started without Node.js.

## Source layout

```
src/
  main.mjs                  entry point: Node.js version check, then hook | serve | command

  hook/hook.mjs             one hook event → identify the session → send it to the helper

  cli/
    commands.mjs            setup | onboard | status | device <id> | add-layer
    print-status.mjs        what status prints
    open-setup.mjs          asks the helper for a setup URL and opens the browser

  helper/
    helper.mjs              builds the parts below and connects them; start and stop
    commands.mjs            answers hooks and commands (event, status, device, add-layer, setup-url)
    keys.mjs                Agent Keys, joystick and New Chat
    lights.mjs              redraws the Agent Key lights after a change
    setup-server.mjs        the setup page and its API
    maintenance.mjs         every 5 s: drop dead sessions, free archived desktop sessions, idle and port-change shutdown
    resources.mjs           loads the setup page, the two layers and the plugin version

  sessions/
    events.mjs              which hook events are tracked and the state each one sets
    identify.mjs            which session a hook event belongs to, and where it runs
    sessions.mjs            the session list: the rules for slots and state, no system calls
    open-session.mjs        bring a session forward or open a new one, in any app
    terminals.mjs           AppleScript for Terminal, iTerm2 and Ghostty
    linux-terminals.mjs     Linux: select a tab and open New Chat in kitty, WezTerm, Konsole and Ghostty
    tmux.mjs                tmux (Linux for now): select a pane, move a client to it, New Chat in a new window
    windows.mjs             Linux: raise a session's terminal window on GNOME, KDE, Hyprland, Sway or X11
    linux-processes.mjs     Linux: a process's TTY, start time and parents, from /proc
    desktop.mjs             claude:// links and Claude Desktop's session files

  device/device.mjs         the Input connection: pairing, device choice, lights, layers, key presses

  shared/
    locations.mjs           the data folder, its files, and the helper's default port
    private-files.mjs       reading and writing files only this user can read
    helper-port.mjs         the helper's port: the default, or the user's choice in port.json
    helper-connection.mjs   callHelper and stopHelper (hooks and commands) and listen (helper)

resources/
  claude-cli-layer.json     the Claude-CLI device layer
  claude-desktop-layer.json the Claude-Desktop device layer
  setup/                    the setup page
```

## One hook event, step by step

1. Claude Code runs `scripts/worklouder hook`. The script picks a Node.js, sets `WORKLOUDER_OWNER_PID`
   to the Claude Code process, and runs `src/main.mjs hook`.
2. `hook/hook.mjs` reads the event and runs `ps` on that process for its TTY and start time (on Linux it
   reads `/proc/<pid>/stat` instead, and checks whether the desktop can raise windows).
3. `sessions/identify.mjs` decides whether the event is tracked, and where the session runs: a
   terminal app (from `TERM_PROGRAM`; on Linux, `window` when the desktop can raise windows) or Claude Desktop (from `CLAUDE_CODE_ENTRYPOINT` and
   `CLAUDE_CODE_HOST_SESSION_ID`).
4. `callHelper("event")` sends it to the helper, starting the helper first if needed.
5. The helper's `Sessions.receive()` updates the session, and the lights redraw.
6. If this is the session's first event and first-run setup hasn't been shown for its layer type, the
   helper's answer carries a setup URL, and the hook opens it in the browser.

## One key press, step by step

1. Input sends `keyTriggered` with the key's identifier, such as `claude.agent.3`.
2. `device.mjs` passes it on if it came from the selected device.
3. `helper/keys.mjs` counts it once and queues it.
4. `sessions/open-session.mjs` brings the session forward: AppleScript for a terminal tab, a
   `claude://code/continue` link for Claude Desktop, or on Linux the desktop's tool for the terminal window.

## Where state lives

| State | Where | Lost when |
|---|---|---|
| Sessions, selected session, last action | Helper memory | The helper stops; hooks rebuild it as sessions send events |
| Setup page tokens | Helper memory | The helper stops; reopen setup |
| Input credentials, chosen device, layers added, first-run setups done | `settings.json` in the data folder | Never; delete the file to start over |
| Helper pid, command token and bound port | `runtime.json` in the data folder | Replaced by each new helper |
| The user's choice of helper port | `port.json` in the data folder | `/worklouder:port default` removes it |
| Node.js downloaded by the plugin | `runtime/` in the data folder | Never |

The data folder is `~/Library/Application Support/Work Louder/Claude Code` on macOS and
`$XDG_DATA_HOME/work-louder/claude-code` (normally `~/.local/share/work-louder/claude-code`) on Linux, or
`WORKLOUDER_STATE_DIR`. `scripts/state-dir` and `shared/locations.mjs` must pick the same folder.

## How Claude Desktop sessions behave

Found by probing Claude Desktop 4.29.0 (Claude Code 2.1.309) with temporary hooks. The desktop code is
built on these, so check them again after a major app update.

- **Hooks run in local desktop Code sessions,** from user settings and installed plugins alike. Each session
  runs its own `claude` process without a TTY. Hooks see `CLAUDE_CODE_ENTRYPOINT=claude-desktop` and
  `CLAUDE_CODE_HOST_SESSION_ID=local_…`, the ID the app's links use. Subagent events carry `agent_id`.
- **The app starts spare sessions** that fire SessionStart but may never get a prompt, so a desktop session
  takes a key on its first prompt, and first-run setup opens then too.
- **The process comes and goes; the session stays.** Quitting the app, its silent background updates, and
  memory pressure end every session's process with SessionEnd while the session stays in the sidebar.
  Opening the session again shows its transcript, and its next prompt starts a new process. So a desktop
  key is kept, marked stopped, until the session itself is gone.
- **`/clear` starts a new conversation in a new process** for the same sidebar session: a new session id with
  the same `local_…` ID. The new conversation takes over the session's key.
- **Archiving and deleting** are the only ways a session is really gone. Archiving keeps the session file
  and sets `isArchived` about a second after SessionEnd reaches the hook; deleting removes the file.
  SessionEnd's reason is "other" in every case, so the plugin reads the file instead
  (`Sessions.releaseArchived`).
- **Links:**
  - `claude://code/continue?session=local_…` opens that exact session, and relaunches the app if needed.
    It is undocumented; it backs the app's "Continue Last Claude Code Session" menu item.
  - `claude://code/new?folder=…` opens a new session in that folder with no dialog.
  - Both need `open -b com.anthropic.claudefordesktop` afterwards, or macOS leaves the previous app in front.
- **Keys in the app:** Page Up/Down and Escape work, and Escape leaves the same transcript as the Deny
  button. Enter, Up/Down, Option+P, typed `/diff` and Space do nothing, so the Claude-Desktop layer uses
  Cmd+Enter (approve), Cmd+Shift+I (model menu), Cmd+Shift+D (diff pane) and Cmd+D (dictation). There is no
  keyboard way to move between a prompt's options, so the encoder keeps Up/Down and Enter.
- **Declining a permission prompt sends no hook event,** so the key stays amber until the next event.

## Assumptions that can break

Each of these is outside the plugin's control. If one changes, this is what happens.

| Assumption | Where | If it breaks |
|---|---|---|
| The helper's port (40000–48999, derived from the data folder path, or the one in `port.json`) is free | `shared/locations.mjs`, `shared/helper-port.mjs` | The helper can't start, so nothing on the device works. Commands say "Port N is used by another app" and point to `/worklouder:port <number>`; hooks fail silently. There is no automatic fallback port. |
| Input listens on port 19147 (or `WORKLOUDER_INPUT_PORT`) | `device/device.mjs` | Setup can't pair; status shows Input disconnected. |
| Node.js 22.4 or later is available, or can be downloaded | `scripts/worklouder`, `scripts/install-node` | Hooks do nothing until Node.js is installed. |
| `ps -o tty=,lstart=` output format | `sessions/identify.mjs` | No session is recognised; keys stay dark. |
| Linux: `/proc/<pid>/stat` field layout, and pseudo-terminals on device majors 136–143 | `sessions/linux-processes.mjs` | No session is recognised; keys stay dark. |
| Linux: the terminal's window belongs to a process above the session (not a separate server process) | `sessions/windows.mjs` | The key reports that the window could not be found. |
| Linux: kitty remote control, `wezterm cli`, Konsole's D-Bus API and Ghostty's GTK actions (`present-surface`, `new-tab`), and the variables each sets in the shell | `sessions/linux-terminals.mjs` | That terminal falls back to raising its window, or the key reports the terminal's error. |
| tmux `list-clients` and `display-message` formats, and the `TMUX`/`TMUX_PANE` variables | `sessions/tmux.mjs` | tmux sessions show lights only, or the key reports tmux's error. |
| Linux: the Window Calls extension's `List` and `Activate` methods | `sessions/windows.mjs` | GNOME Wayland sessions show lights only, or report that the extension needs an update. |
| Terminal, iTerm2 and Ghostty AppleScript dictionaries expose each tab's TTY | `sessions/terminals.mjs` | Agent Keys can't bring tabs forward; the error names the app. Ghostty needs 1.4 or later. |
| Claude Desktop sets `CLAUDE_CODE_ENTRYPOINT=claude-desktop` and `CLAUDE_CODE_HOST_SESSION_ID=local_…` for hooks | `sessions/identify.mjs` | Desktop sessions are ignored (no TTY), so they get no keys. |
| `claude://code/continue?session=…` opens a specific session. **Undocumented**: it backs the app's "Continue Last Claude Code Session" menu item | `sessions/desktop.mjs` | Agent Keys stop switching Claude Desktop sessions. |
| Claude Desktop keeps sessions in `~/Library/Application Support/Claude/claude-code-sessions/<account>/<org>/local_….json` with `isArchived` | `sessions/desktop.mjs` | Archived or deleted desktop sessions keep their keys until the helper restarts. |
| Claude Desktop writes `isArchived` within 2 s of SessionEnd | `sessions/sessions.mjs` (`ARCHIVE_DELAY`) | No harm: the next check, 5 s later, sees it. |
| Claude Desktop's keyboard shortcuts (Cmd+Enter, Cmd+Shift+I, Cmd+Shift+D, Cmd+D) | `resources/claude-desktop-layer.json` | Those keys on the Claude-Desktop layer stop working. |
| Input reports a release and then a click for one press | `helper/keys.mjs` | A key could act twice, or not at all. |
