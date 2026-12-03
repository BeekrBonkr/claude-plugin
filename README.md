# Work Louder for Claude Code

Use a Codex Micro or Creator Micro V2 with Claude Code in Terminal, iTerm2 or Ghostty, or in Code sessions in the Claude desktop app, on macOS. On Linux, Agent Keys light up for terminal sessions and bring their terminal window forward; see [Linux](#linux). The plugin uses InputKit to connect to the local WebSocket API in Work Louder Input. Input handles the hardware connection.

The plugin runs on Node.js, and you don't need to install it. If your `PATH` has Node.js 22.4 or later, the plugin uses it. Otherwise, the first time it runs, it downloads the official Node.js 22.23.4 for your Mac or Linux computer from nodejs.org (about 26 MB on macOS, 30 MB on Linux), checks it against the SHA-256 hash pinned in `scripts/node-runtime`, and keeps it for later sessions. Until the download finishes, the device lights stay off; setup opens on its own once it's done.

## Platform support

This plugin is built for macOS, with basic Linux support. Agent Keys depend on finding the exact tab, pane or desktop session that runs each Claude Code session. On macOS, Terminal, iTerm2 and Ghostty expose each tab's TTY through AppleScript, so the plugin can match sessions exactly, and Claude Desktop opens a session from a `claude://` link. Windows Terminal has no equivalent: nothing maps a running process to its tab or pane, so a Windows version couldn't reliably select the right session.

On Linux, the plugin finds each session through `/proc` and raises the window of the terminal it runs in, but can't yet select the session's tab inside that window. See [Linux](#linux).

## Install and set up

1. Install the Claude Code CLI or the Claude desktop app, and open a version of Work Louder Input that supports the WebSocket API. Connect your Micro in Input.
2. Add the marketplace and install the plugin:

   ```sh
   claude plugin marketplace add worklouder/claude-plugin
   claude plugin install worklouder@worklouder
   ```

3. Start Claude Code normally. On the first terminal session, or the first prompt in a Claude Desktop Code session, the local Work Louder setup page opens and makes one authorization request. Approve **Work Louder for Claude Code** in Input. A denial, restart, or later revocation is never retried automatically.
4. In the setup page, select a device if more than one is connected and confirm the layer for the place you opened setup from: **Install Claude Code CLI layer** adds the **Claude-CLI** layer, and **Install Claude Code Desktop layer** adds the **Claude-Desktop** layer. Input appends the layer to the profile named on the page without changing existing layers. A failed or uncertain write is never retried automatically.
5. Select **Claude-CLI** or **Claude-Desktop** on the device. Future Claude sessions reconnect automatically without opening setup again.

Setup opens on its own once for each layer: if you start in the terminal, it opens again the first time you prompt a Code session in Claude Desktop, so you can add the Claude-Desktop layer too. Both layers show all your sessions, terminal and desktop.

Run `/worklouder:setup` inside Claude Code to reopen pairing and layer setup; it offers the layer for the place you run it from. Run `/worklouder:status` to see the connection, selected device, Agent Key slots, and recent control result. Users never need the plugin cache path or its internal launcher.

The first Agent Key switch in each terminal app may ask macOS for permission to control Terminal, iTerm2 or Ghostty. Allow it in **Privacy & Security → Automation**.

## Controls

These are the Claude-CLI layer's controls. The Claude-Desktop layer differs where noted in [Claude Desktop](#claude-desktop).

| Control | Behavior |
| --- | --- |
| Agent Keys 1–6 | Activate the assigned Claude Code session: a terminal session in Terminal, iTerm2 or Ghostty using its TTY, or a Code session in Claude Desktop. The first six observed sessions occupy the keys in arrival order. A closed session frees its slot. |
| Encoder rotate / press | Send Up or Down to move through questions, menus, and prompt history. Press to send Enter and accept the highlighted option. |
| Joystick left / right | Switch to the previous or next focusable Claude Code session. |
| Joystick up / down | Send Page Up or Page Down to scroll the conversation. |
| Lights | White idle, blue working, amber waiting, green completed, red turn failure. The last selected or prompted session pulses. Empty keys are off. |
| Review Changes | Type `/diff` and press Enter to open Claude Code's interactive changes viewer. |
| New Chat | Run `claude` from the selected session's project in the same terminal app. iTerm2 and Ghostty open a new tab in the selected session's window; Terminal opens a new window. The new shell must be able to find `claude`. When the selected session is in Claude Desktop, New Chat opens a new Code session there instead. |
| Approve / Send | Send a native Enter to the focused app. |
| Decline | Send a native Escape. In Claude Code this declines a permission prompt or interrupts the current turn, depending on the active screen. |
| Model picker | Send Option+P. Claude Code needs Option to act as Meta: enable **Use Option as Meta key** in the Terminal profile, set **Left Option key** to **Esc+** in the iTerm2 profile, or set `macos-option-as-alt = true` in Ghostty. |
| Microphone | Send Space to Claude Code voice dictation. Voice mode must be enabled first. |

Before using the Microphone key, run `/voice` once inside Claude Code and complete its microphone check. Claude Code remembers the setting for future sessions. The default `/voice hold` mode records while the key is held; `/voice tap` starts recording on the first press and stops on the second.

Permission lights are observational. Use Claude Code's confirmation dialog for approvals.

## Claude Desktop

Code sessions in the Claude desktop app light their Agent Keys like terminal sessions, and the keys, joystick and New Chat open them in the app. Add the **Claude-Desktop** layer for the app's shortcuts:

| Control | Claude-Desktop layer |
| --- | --- |
| Approve | Cmd+Enter approves a permission prompt. |
| Decline | Escape, as in the CLI layer. It declines a permission prompt and stops the turn. |
| Model picker | Cmd+Shift+I opens the model menu. |
| Review Changes | Cmd+Shift+D shows or hides the diff pane. |
| Microphone | Cmd+D starts or stops dictation. |
| Encoder | Up, Down and Enter, as in the CLI layer. Claude Desktop has no keyboard control for moving between the options of a permission prompt or question, so pick those with the mouse. |
| Joystick up / down | Page Up and Page Down, as in the CLI layer. |
| New Chat | Opens a new Code session in the selected session's project folder. Claude Desktop may ask you to confirm the folder. A session started without a project opens the new-session page without one. |

How desktop sessions use the keys:

- **A session takes a key on its first prompt.** Claude Desktop starts spare sessions in the background when it launches; they don't take keys until you use them.
- **The key stays while the session is in the sidebar.** Claude Desktop stops a session's process when it quits, updates itself in the background, or runs low on memory, and starts it again when you open the session. The key keeps its color meanwhile, and pressing it reopens and resumes the session.
- **Archiving or deleting the session frees its key** within a few seconds. The plugin reads Claude Desktop's session records in `~/Library/Application Support/Claude/claude-code-sessions` to tell an archived session from a stopped one.
- **Cloud and SSH sessions are not tracked.** They run on another machine.

The plugin opens desktop sessions with `claude://code/continue?session=…`, the link behind Claude Desktop's own **Continue Last Claude Code Session** menu item, and New Chat uses `claude://code/new`. Claude Desktop documents `claude://code/new` but not `claude://code/continue`, so a future Claude Desktop update could change it.

## Supported terminals and limitations

Agent Keys, joystick session switching and New Chat work in these apps when Claude Code runs directly in a tab, window or split pane:

| App | Requirement | Notes |
| --- | --- | --- |
| Terminal | Included with macOS | New Chat opens a new window, because Terminal's AppleScript has no command for a new tab. |
| iTerm2 | Verified with 3.7.7 | Tabs and split panes are matched exactly by TTY. |
| Ghostty | 1.4.0 or later | Ghostty added AppleScript in 1.3.0, but the plugin needs each terminal's TTY, which is verified in 1.4.0. Older versions report "Update Ghostty to use Agent Keys with it." AppleScript must stay enabled; `macos-applescript = false` turns it off. |

Limitations:

- **Other terminals show lights only.** Sessions in VS Code, Cursor, Warp, WezTerm, Kitty, Alacritty and other apps light their Agent Key, but pressing it, switching with the joystick, or New Chat from them does nothing. `/worklouder:status` marks them "(lights only)".
- **Multiplexers show lights only.** Sessions inside tmux or GNU screen can't be matched to a tab, even when the multiplexer runs in a supported app.
- **The terminal is detected once, when the session starts,** from the `TERM_PROGRAM` variable. A session started through a wrapper that changes or removes it shows lights only.
- **Each app asks for Automation permission separately.** If you deny it, the key reports which app to allow in **Privacy & Security → Automation**.
- **Only the first six sessions get Agent Keys.** The joystick cycles through those six; later sessions take a key when an earlier one closes.
- **New Chat follows the selected session.** It opens in that session's app and project. In iTerm2 and Ghostty it opens a new window instead of a tab if the selected session's window has closed.
- **Background sessions are not tracked.** Sessions started with `claude --bg` or moved to the background have no terminal tab of their own, so they don't light or use an Agent Key, even while open through `claude attach`. Use `claude agents` to manage them.
- **Remote sessions are not tracked.** Claude Code sessions running remotely don't report to the device.

## Linux

On Linux, every Claude Code session in a terminal lights its Agent Key. In kitty, WezTerm, Konsole and Ghostty, pressing the key selects the session's exact tab or split, and New Chat opens a tab next to it; see [Linux terminals](#linux-terminals). In other terminals, pressing the key brings the session's terminal window to the front. This is the "window only" level: the plugin can't select a tab or split inside the window yet, so a terminal with several tabs comes forward on whichever tab was showing. `/worklouder:status` marks these sessions "(window only)". Where the desktop can't raise windows, sessions show lights only, as other terminals do on macOS.

The plugin finds the terminal by walking up from the Claude Code process to the nearest parent that owns a window, and asks the desktop to raise it:

| Desktop | What you need | Tested | Known limits |
| --- | --- | --- | --- |
| GNOME on Wayland | The [Window Calls](https://extensions.gnome.org/extension/4724/window-calls/) extension, installed and enabled. GNOME has no other way for an app to raise another app's window. | Yes: GNOME Shell 50.6 on Nobara 44 (Fedora 44), Window Calls 21, with Ghostty 1.4.0 on the desktop, and Ptyxis 50.1 in a headless GNOME Shell 50.6. | Without the extension, sessions show lights only. |
| X11 (any desktop, including GNOME on Xorg) | `xdotool` | Not yet on a real X11 session. | A terminal that runs several windows from one process raises its most recently created window, which may not be the session's. Minimized windows are found with a second search. |
| KDE Plasma (Wayland or X11) | [`kdotool`](https://github.com/jinliu/kdotool) | Not yet on a real desktop. | Same as X11: a terminal with several windows raises the most recent one. |
| Hyprland | Nothing: uses `hyprctl` | Not yet on a real desktop. | The plugin tries the Lua dispatcher of newer Hyprland releases first, then the older `focuswindow` form. |
| Sway | Nothing: uses `swaymsg` | Not yet on a real desktop. | |

Other Wayland compositors, such as COSMIC or wlroots desktops other than Sway, show lights only.

Also on Linux:

- **New Chat** works in the terminals below. In other terminals the key reports that you need to start `claude` in a new tab yourself.
- **Setup** opens in your default browser with `xdg-open`.
- **Data folder** is `$XDG_DATA_HOME/work-louder/claude-code`, normally `~/.local/share/work-louder/claude-code`.
- **Node.js** is the `linux-x64` or `linux-arm64` build from nodejs.org, checked with `sha256sum`.
- **tmux** sessions select their pane; see [tmux on Linux](#tmux-on-linux). **GNU screen** sessions show lights only, as on macOS.
- **Claude Desktop** isn't covered on Linux.

### Linux terminals

In these terminals, Agent Keys and the joystick select the session's own tab or split and then raise the terminal's window as described above, and New Chat opens a tab in the selected session's window, in its project folder, running `claude`. The terminal is recognised from the variables it sets in the session's shell, when the session starts.

| Terminal | What it needs | Tested | Notes |
| --- | --- | --- | --- |
| kitty | `allow_remote_control yes` (or `socket-only`) and a `listen_on` socket in `kitty.conf`, for example `listen_on unix:@kitty`. Restart kitty after changing them. | Not yet with the real app. | Without `listen_on` the key reports which settings to add. |
| WezTerm | Nothing: uses `wezterm cli`, which comes with WezTerm. | Not yet with the real app. | Selecting a pane switches to its tab in WezTerm 20230326 and later. |
| Konsole | Nothing to select tabs. For New Chat to start `claude`, Konsole 25.12 and later need **Enable the security sensitive parts of the DBus API** in Konsole's settings. | Not yet with the real app. | Without that setting New Chat still opens a tab in the project folder, and the key asks you to start `claude` there. |
| Ghostty (GTK, Linux) | Nothing: uses Ghostty's D-Bus actions. Ghostty must keep its default application ID: a custom `class` in its config stops it. | Partly: Ghostty 1.4.0 on Nobara 44 (Fedora 44), GNOME 50.6 Wayland. New Chat and the select call work; switching between two tabs hasn't been watched yet. | New Chat starts `claude` through your login shell, and the shell stays open when `claude` exits. |

These are covered on Linux only. On macOS, kitty and WezTerm sessions show lights only, as before.

Limits:

- **A terminal started from another terminal's shell** inherits that terminal's variables. If the outer terminal is one of these, its variables can win and the key selects the wrong terminal. Start terminals from the desktop instead.
- **GNOME Terminal, Ptyxis and other VTE terminals** tell the shell nothing that identifies its tab, so they stay at the window-only level.

### tmux on Linux

Sessions inside tmux take Agent Keys like any other. Pressing a key selects the session's tmux window and pane. If no tmux client is showing that tmux session, the most recently active client is switched to it. The plugin then finds the terminal that client runs in: in kitty, WezTerm, Konsole or Ghostty it selects the client's tab, and in any terminal it raises the window, as described above. New Chat opens a new tmux window next to the session's, in its folder, running `claude`.

| What it needs | Tested | Limits |
| --- | --- | --- |
| Nothing beyond `tmux` itself. | Not yet with the real app. | Several clients on one tmux session: the most recently active one is brought forward. A session with no client attached reports "No terminal is attached to that tmux session." The tmux server must be reachable at the socket in the session's `TMUX` variable. |

On macOS, tmux sessions still show lights only.

## Examples

- **Run several sessions at once.** Start Claude Code in a few Terminal, iTerm2 or Ghostty tabs. Each session lights its own Agent Key: blue while it works, amber when it waits for you, green when it's done. Press a key to jump to that session's tab, or push the joystick left or right to step through them.
- **Answer a prompt without the mouse.** When a key turns amber, press it to bring that session forward, turn the encoder to pick an option, then press Approve to accept or Decline to refuse.
- **Review what changed.** When a key turns green, press it, then press Review Changes to open `/diff`. Press New Chat to start a fresh `claude` in the same project.

## Troubleshooting

Run `/worklouder:status` first. It shows the Input connection, the selected device, the Agent Key slots, the last control result and the Node.js in use.

- **The lights stay off and status says Input is disconnected.** Open Work Louder Input, make sure it's a version with the WebSocket API, and connect your Micro. The plugin reconnects on its own; run `/worklouder:status` again after a few seconds.
- **Status says Work Louder is downloading Node.js, or that it needs Node.js 22.4 or later.** The first run downloads Node.js from nodejs.org. Check that your computer can reach nodejs.org, or install Node.js 22.4 or later yourself, then run `/worklouder:status` again.
- **"Input authorization was revoked", or you denied the request.** Run `/worklouder:setup` and approve **Work Louder for Claude Code** in Input.
- **The keys light up but pressing them does nothing.** Select the **Claude-CLI** or **Claude-Desktop** layer on the device. If status says Input couldn't find the Agent Keys, run `/worklouder:setup` and add the layer.
- **A key reports that the helper needs permission to control an app.** Allow it in **System Settings → Privacy & Security → Automation**, then press the key again.
- **A session's key lights but can't be selected.** The session runs outside Terminal, iTerm2, Ghostty and Claude Desktop, or inside tmux or screen. See [Supported terminals and limitations](#supported-terminals-and-limitations).
- **On Linux, keys show lights only, or report a missing tool.** Install what your desktop needs, as listed in [Linux](#linux), then start a new Claude Code session: the plugin checks the desktop when a session sends an event.
- **Model picker does nothing.** In a terminal, set Option to act as Meta, as described in [Controls](#controls). In Claude Desktop, select the **Claude-Desktop** layer: the CLI layer's shortcuts don't work there.
- **A desktop key stays lit after you closed the session.** Only archiving or deleting a session frees its key; a session that's still in Claude Desktop's sidebar keeps it.
- **"Port … is used by another app."** Another app took the port the helper listens on. Pick a free one, as described in [Change the helper port](#change-the-helper-port).
- **"Could not start the local Work Louder helper."** Run the command again. If it keeps failing, report it at [feedback.worklouder.cc](https://feedback.worklouder.cc/) with the output of `/worklouder:status`.

## Change the helper port

The plugin's local helper listens on `127.0.0.1`. The port is chosen from the data folder path, between 40000 and 48999, and `/worklouder:status` shows it. If another app needs that port, choose a different one:

- `/worklouder:port` shows the port in use and whether it's the default or your choice.
- `/worklouder:port 45123` uses port 45123. Any port from 1024 to 65535 works.
- `/worklouder:port default` goes back to the default.

Outside Claude Code, run `scripts/worklouder port` with the same arguments from the plugin folder. The command refuses a port another app already uses. A change stops the running helper, and the next Claude Code event starts it on the new port. Your choice is saved in `port.json` in the data folder and applies to Claude Code in the terminal and in Claude Desktop. Use the command instead of editing the file; if the file is invalid, commands report it rather than falling back to the default.

## What the plugin runs, stores and sends

- **Hooks.** Claude Code runs `scripts/worklouder` on session, prompt, tool and permission events. The hooks forward only session identity (including Claude Desktop's session ID), lifecycle, process and terminal information, and the working directory to the local helper. They never send prompts, responses or tool input and output.
- **Local helper.** The plugin starts one helper process when a session or setup command needs it. It connects to Input at `ws://127.0.0.1:19147/input`, reconnects with saved Input authorization, shares one device connection across sessions, and exits after about 90 seconds with no active sessions or setup activity.
- **Setup page.** The setup page is served only on loopback, uses an ephemeral bearer token removed from the address bar, rejects other browser origins, and requires a current device and profile confirmation before each layer write. It opens in your browser once for the Claude-CLI layer and once for the Claude-Desktop layer, on the first session of each kind.
- **Terminal control.** Agent Keys, joystick switching and New Chat use AppleScript to select a tab by its TTY or open a new one in Terminal, iTerm2 or Ghostty. macOS asks before each app is controlled the first time. On Linux, the keys read `/proc` to find the terminal's process and raise its window with the desktop's tool listed in [Linux](#linux).
- **Claude Desktop.** For desktop sessions, the keys open `claude://code/` links with `open` and bring Claude Desktop to the front. The helper reads, but never changes, Claude Desktop's session records to learn when a session is archived or deleted.
- **Network.** The plugin talks only to Input on your computer. The one exception is the Node.js download from nodejs.org, which happens only when no Node.js 22.4 or later is on your `PATH`. When Claude Code installs the plugin, it may also install the pinned InputKit version from the npm registry because the plugin includes `package-lock.json`; the plugin already ships the same version.
- **Stored files.** Saved pairing and device selection use a private file in `~/Library/Application Support/Work Louder/Claude Code` (on Linux, `~/.local/share/work-louder/claude-code`); a port you choose is saved next to it in `port.json`. A downloaded Node.js is kept in its `runtime` folder. Uninstalling the plugin doesn't remove that folder; `/worklouder:status` shows which Node.js the plugin uses, and you can delete the folder after uninstalling.

## Develop

[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) explains the processes, the source layout, where state lives, and the outside assumptions that can break. [docs/MANUAL-TESTING.md](docs/MANUAL-TESTING.md) is the checklist for testing with a real device.

Run `npm ci --ignore-scripts`, `npm test`, and `npm run validate`. For development from source, use Node 22.4 or later on PATH or set `WORKLOUDER_NODE_PATH` to its executable.

To move to a newer Node.js, change `node_version` in `scripts/node-runtime` and replace the four hashes with the `darwin-arm64.tar.xz`, `darwin-x64.tar.xz`, `linux-arm64.tar.xz` and `linux-x64.tar.xz` entries from that release's `SHASUMS256.txt`. The next run downloads the new version and removes the old one.

InputKit has no runtime dependencies, and its installed copy in `node_modules/@worklouder/input-kit` is committed so the plugin works without `npm install`. After changing its version, run `npm install` and commit the updated folder; `npm run validate` checks that it matches the lockfile. `ws` is a development dependency for the tests only.

## Feedback and issues

Report problems and share ideas at [feedback.worklouder.cc](https://feedback.worklouder.cc/).

## License

Apache License 2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
