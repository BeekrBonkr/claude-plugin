# Work Louder for Claude Code

Use a Codex Micro or Creator Micro V2 with Claude Code in a terminal on macOS or Linux. The plugin uses InputKit to connect to the local WebSocket API in Work Louder Input. Input handles the hardware connection.

The plugin runs on Node.js, and you don't need to install it. If your `PATH` has Node.js 22.4 or later, the plugin uses it. Otherwise, the first time it runs, it downloads the official Node.js 22.23.4 for your computer from nodejs.org (about 30 MB), checks it against the SHA-256 hash pinned in `scripts/node-runtime`, and keeps it for later sessions. Until the download finishes, the device lights stay off; setup opens on its own once it's done.

## Platform support

The plugin runs on macOS and Linux. Lights, setup and pairing work the same on both. Agent Keys depend on finding the exact tab or pane that runs each Claude Code session, and how well that works depends on the terminal:

| Reach | What a key does | Where |
| --- | --- | --- |
| Exact | Selects the session's own tab or pane | Terminal, iTerm2 and Ghostty on macOS; kitty, WezTerm and Konsole; any terminal when the session runs in tmux |
| Window only | Raises the terminal's window without choosing a tab | Other terminals on Linux, when the desktop can raise windows |
| Lights only | Nothing; the key still shows the session's state | Everything else |

See [Supported terminals and limitations](#supported-terminals-and-limitations) for what each terminal and desktop needs.

Windows is not supported. Windows Terminal has nothing that maps a running process to its tab or pane, so the plugin couldn't reliably select the right session there.

## Install and set up

1. Install Claude Code CLI and open a version of Work Louder Input that supports the WebSocket API. Connect your Micro in Input.
2. Add the marketplace and install the plugin:

   ```sh
   claude plugin marketplace add worklouder/claude-plugin
   claude plugin install worklouder@worklouder
   ```

3. Start Claude Code normally. On the first session, the local Work Louder setup page opens once and makes one authorization request. Approve **Work Louder for Claude Code** in Input. A denial, restart, or later revocation is never retried automatically.
4. In the setup page, select a device if more than one is connected and confirm adding the **Claude Code** layer to the profile named on the page. Input appends the layer without changing existing layers. A failed or uncertain write is never retried automatically.
5. Select **Claude Code** on the device. Future Claude sessions reconnect automatically without opening setup again.

Run `/worklouder:setup` inside Claude Code to reopen pairing and layer setup. Run `/worklouder:status` to see the connection, selected device, Agent Key slots, and recent control result. Users never need the plugin cache path or its internal launcher.

On macOS, the first Agent Key switch in each terminal app may ask for permission to control Terminal, iTerm2 or Ghostty. Allow it in **Privacy & Security → Automation**.

## Controls

| Control | Behavior |
| --- | --- |
| Agent Keys 1–6 | Activate the assigned running Claude Code session in its terminal. The first six observed sessions occupy the keys in arrival order. A closed session frees its slot. |
| Encoder rotate / press | Send Up or Down to move through questions, menus, and prompt history. Press to send Enter and accept the highlighted option. |
| Joystick left / right | Switch to the previous or next focusable Claude Code session. |
| Joystick up / down | Send Page Up or Page Down to scroll the conversation. |
| Lights | White idle, blue working, amber waiting, green completed, red turn failure. The last selected or prompted session pulses. Empty keys are off. |
| Review Changes | Type `/diff` and press Enter to open Claude Code's interactive changes viewer. |
| New Chat | Run `claude` from the selected session's project in the same terminal app. iTerm2, Ghostty, kitty, WezTerm and Konsole open a new tab, tmux opens a new window, and Terminal opens a new app window. The new shell must be able to find `claude`. |
| Approve / Send | Send a native Enter to the focused app. |
| Decline | Send a native Escape. In Claude Code this declines a permission prompt or interrupts the current turn, depending on the active screen. |
| Model picker | Send Option+P (Alt+P on Linux, where it needs no setup). On macOS, Claude Code needs Option to act as Meta: enable **Use Option as Meta key** in the Terminal profile, set **Left Option key** to **Esc+** in the iTerm2 profile, or set `macos-option-as-alt = true` in Ghostty. |
| Microphone | Send Space to Claude Code voice dictation. Voice mode must be enabled first. |

Before using the Microphone key, run `/voice` once inside Claude Code and complete its microphone check. Claude Code remembers the setting for future sessions. The default `/voice hold` mode records while the key is held; `/voice tap` starts recording on the first press and stops on the second.

Permission lights are observational. Use Claude Code's confirmation dialog for approvals.

## Supported terminals and limitations

Agent Keys, joystick session switching and New Chat work in these apps when Claude Code runs directly in a tab, window or split pane.

### macOS

| App | Requirement | Notes |
| --- | --- | --- |
| Terminal | Included with macOS | New Chat opens a new window, because Terminal's AppleScript has no command for a new tab. |
| iTerm2 | Verified with 3.7.7 | Tabs and split panes are matched exactly by TTY. |
| Ghostty | 1.4.0 or later | Ghostty added AppleScript in 1.3.0, but the plugin needs each terminal's TTY, which is verified in 1.4.0. Older versions report "Update Ghostty to use Agent Keys with it." AppleScript must stay enabled; `macos-applescript = false` turns it off. |

### Linux and cross-platform terminals

| App | Requirement | Notes |
| --- | --- | --- |
| kitty | Remote control over a socket | Set `allow_remote_control socket-only` and `listen_on unix:/tmp/kitty-{kitty_pid}` in `kitty.conf`, then restart kitty. Without them the key reports what to set. |
| WezTerm | `wezterm` on `PATH` | Uses `wezterm cli`. |
| Konsole | `dbus-send` on `PATH` | Uses Konsole's D-Bus interface. If Konsole refuses commands over D-Bus, New Chat opens the tab in the project and asks you to start `claude` there. |
| tmux | Any terminal | The key selects the session's tmux window and pane, and moves an attached client to its tmux session if none shows it. On Linux the plugin then also selects and raises the terminal that client runs in. |

These drivers follow each terminal's documented interface, but they have not yet been tested against the real apps. Please report what you see.

On Linux a terminal can select its own tab but can't always bring its window to the front. That part depends on the desktop:

| Desktop | Requirement |
| --- | --- |
| X11 (any desktop) | `xdotool` |
| KDE Plasma (Wayland or X11) | [`kdotool`](https://github.com/jinliu/kdotool) |
| Hyprland, Sway | Nothing; the compositor's own tools are used |
| GNOME on Wayland | The [Window Calls](https://extensions.gnome.org/extension/4724/window-calls/) extension. GNOME has no other way for one app to raise another's window. |

Without it, a key still selects the right tab or tmux pane; the window just stays where it is. Terminals outside the list above, such as Ptyxis, GNOME Terminal, Ghostty on Linux, Alacritty and foot, are "window only": the key raises the terminal's window but can't choose the tab, because those terminals don't tell a session which tab it is in. Run Claude Code in tmux inside them for exact switching.

Limitations:

- **Other terminals show lights only on macOS.** Sessions in VS Code, Cursor, Warp, Alacritty and other apps light their Agent Key, but pressing it, switching with the joystick, or New Chat from them does nothing. `/worklouder:status` marks them "(lights only)", or "(window only)" on Linux when the window can be raised.
- **GNU screen shows lights only.** Sessions inside screen can't be matched to a tab. tmux sessions can.
- **The terminal is detected once, when the session starts,** from its environment variables. A session started through a wrapper that changes or removes them shows lights only.
- **A terminal with several windows in one process may raise the wrong one on Linux.** The desktop finds windows by process, so the most recent window of that terminal comes forward. The tab selection inside it is still exact.
- **Each macOS app asks for Automation permission separately.** If you deny it, the key reports which app to allow in **Privacy & Security → Automation**.
- **Only the first six sessions get Agent Keys.** The joystick cycles through those six; later sessions take a key when an earlier one closes.
- **New Chat follows the selected session.** It opens in that session's app and project. In iTerm2 and Ghostty it opens a new window instead of a tab if the selected session's window has closed. Window-only terminals have no New Chat.
- **Remote sessions are not tracked.** Claude Code sessions running remotely don't report to the device.

## Examples

- **Run several sessions at once.** Start Claude Code in a few terminal tabs. Each session lights its own Agent Key: blue while it works, amber when it waits for you, green when it's done. Press a key to jump to that session's tab, or push the joystick left or right to step through them.
- **Answer a prompt without the mouse.** When a key turns amber, press it to bring that session forward, turn the encoder to pick an option, then press Approve to accept or Decline to refuse.
- **Review what changed.** When a key turns green, press it, then press Review Changes to open `/diff`. Press New Chat to start a fresh `claude` in the same project.

## Troubleshooting

Run `/worklouder:status` first. It shows the Input connection, the selected device, the Agent Key slots, the last control result and the Node.js in use.

- **The lights stay off and status says Input is disconnected.** Open Work Louder Input, make sure it's a version with the WebSocket API, and connect your Micro. The plugin reconnects on its own; run `/worklouder:status` again after a few seconds.
- **Status says Work Louder is downloading Node.js, or that it needs Node.js 22.4 or later.** The first run downloads Node.js from nodejs.org. Check that your computer can reach nodejs.org, or install Node.js 22.4 or later yourself, then run `/worklouder:status` again.
- **"Input authorization was revoked", or you denied the request.** Run `/worklouder:setup` and approve **Work Louder for Claude Code** in Input.
- **The keys light up but pressing them does nothing.** Select the **Claude Code** layer on the device. If status says Input couldn't find the Agent Keys, run `/worklouder:setup` and add the layer.
- **A key reports that the helper needs permission to control an app.** Allow it in **System Settings → Privacy & Security → Automation**, then press the key again.
- **A session's key lights but can't be selected.** The session runs in a terminal the plugin can't control, or inside GNU screen. See [Supported terminals and limitations](#supported-terminals-and-limitations).
- **On Linux, the right tab is selected but the window doesn't come forward.** The desktop needs a tool to raise windows. The last control result in `/worklouder:status` names it; see the desktop table in [Supported terminals and limitations](#supported-terminals-and-limitations).
- **Model picker does nothing on macOS.** Set Option to act as Meta in your terminal, as described in [Controls](#controls).
- **"Could not start the local Work Louder helper."** Run the command again. If it keeps failing, report it at [feedback.worklouder.cc](https://feedback.worklouder.cc/) with the output of `/worklouder:status`.

## What the plugin runs, stores and sends

- **Hooks.** Claude Code runs `scripts/worklouder` on session, prompt, tool and permission events. The hooks forward only session identity, lifecycle, process and terminal information, and the working directory to the local helper. They never send prompts, responses or tool input and output.
- **Local helper.** The plugin starts one helper process when a session or setup command needs it. It connects to Input at `ws://127.0.0.1:19147/input`, reconnects with saved Input authorization, shares one device connection across sessions, and exits after about 90 seconds with no active sessions or setup activity.
- **Setup page.** The setup page is served only on loopback, uses an ephemeral bearer token removed from the address bar, rejects other browser origins, and requires a current device and profile confirmation before each layer write. On the first session it opens once in your browser.
- **Terminal control.** On macOS, Agent Keys, joystick switching and New Chat use AppleScript to select a tab by its TTY or open a new one in Terminal, iTerm2 or Ghostty. macOS asks before each app is controlled the first time. Elsewhere they run the terminal's own command (`kitty @`, `wezterm cli`, `tmux`, or Konsole over D-Bus) and, on Linux, the desktop's window tool listed above.
- **Network.** The plugin talks only to Input on your computer. The one exception is the Node.js download from nodejs.org, which happens only when no Node.js 22.4 or later is on your `PATH`. When Claude Code installs the plugin, it may also install the pinned InputKit version from the npm registry because the plugin includes `package-lock.json`; the plugin already ships the same version.
- **Stored files.** Saved pairing and device selection use a private file in `~/Library/Application Support/Work Louder/Claude Code` on macOS, or `~/.local/share/work-louder/claude-code` on Linux (under `XDG_DATA_HOME` if you set it). A downloaded Node.js is kept in its `runtime` folder. Uninstalling the plugin doesn't remove that folder; `/worklouder:status` shows which Node.js the plugin uses, and you can delete the folder after uninstalling.

## Develop

Run `npm ci --ignore-scripts`, `npm test`, and `npm run validate`. For development from source, use Node 22.4 or later on PATH or set `WORKLOUDER_NODE_PATH` to its executable.

To move to a newer Node.js, change `node_version` in `scripts/node-runtime` and replace the four hashes with the `darwin` and `linux` `arm64.tar.xz` and `x64.tar.xz` entries from that release's `SHASUMS256.txt`. The next run downloads the new version and removes the old one.

InputKit has no runtime dependencies, and its installed copy in `node_modules/@worklouder/input-kit` is committed so the plugin works without `npm install`. After changing its version, run `npm install` and commit the updated folder; `npm run validate` checks that it matches the lockfile. `ws` is a development dependency for the tests only.

## Feedback and issues

Report problems and share ideas at [feedback.worklouder.cc](https://feedback.worklouder.cc/).

## License

Apache License 2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
