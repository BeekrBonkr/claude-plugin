# macOS validation

## Passed

- Claude Code 2.1.311 validated both manifests with `--strict`. The package check also verified the launcher, setup and status skills, local setup assets, and device layer identifiers.
- All 11 automated tests passed. They cover InputKit pairing and reconnection with a simulated server, per-key lighting, lifecycle state, stale-session protection, terminal detection, per-terminal focus and New Chat scripts, terminal error messages, and the complete first-run browser flow.
- The onboarding test verifies the one-time setup claim, one automatic authorization attempt, bearer-token and browser-origin enforcement, current device/profile confirmation, and one confirmed layer write.
- Two actual Claude Code CLI processes loaded the plugin and answered a local model fixture. Each supplied a distinct TTY, caused its own Agent Key to turn blue on a simulated Input server, and released its slot on exit.
- A separate macOS Terminal probe switched between two exact TTYs in both directions and restored the starting selection.
- Every focus and New Chat AppleScript compiled against the installed apps. The plugin's focus code switched by TTY from Terminal to iTerm2 3.7.7, to Ghostty 1.4.0, and back to Terminal, and typed input reached the focused iTerm2 and Ghostty sessions. New Chat opened a tab running `claude` in the existing iTerm2 window and the existing Ghostty window.

## Hardware acceptance

Start a new Claude Code session with the real Input app running. Confirm that setup opens once, Input shows one authorization request, and `/worklouder:setup` reopens the page. Confirm the Claude Code layer on a target profile, then check the device's physical lighting and Agent Keys. Verify that the encoder sends Up, Down and Enter; the joystick switches sessions left and right; and joystick up and down send Page Up and Page Down. Repeat Agent Key and joystick switching with sessions in Terminal, iTerm2 and Ghostty open at once, including an iTerm2 split pane and a second Ghostty tab, and confirm New Chat opens in the selected session's app. Confirm Review Changes opens `/diff`, Approve sends Enter, the key beside Microphone opens New Chat, and Microphone sends Space after `/voice` is enabled. The simulated tests exercise these integration paths without changing the real device's profiles or pairing settings.

# Linux validation

## Passed

- All 19 automated tests passed on Fedora-based Linux (x86_64, Node.js 22.22.2). They add the data folder on each platform, terminal detection from the environment, the kitty, WezTerm, Konsole and tmux command lines for selecting a session and opening a new one, and the window-raising commands for Hyprland, Sway, KDE Plasma, X11 and GNOME.
- `scripts/install-node` downloaded Node.js 22.23.4 for linux-x64 from nodejs.org, matched the pinned SHA-256 hash and ran it.
- A hook event sent for a real Claude Code process started the helper, which tracked the session on its `pts` terminal, and `worklouder status` listed it in Agent Key slot 1.
- With the Linux build of Input and a Creator Micro V2 Pro on USB, the 1.0.0 plugin paired, Input confirmed the Claude Code layer, and the helper reconnected with its saved credentials in later sessions and tracked a live Claude Code session.
- InputKit 0.4.0 connected to the same Input build, authenticated, read the device and its active profile, and Input accepted per-key lighting for `claude.agent.1` and answered an unknown identifier with error -32009. The 1.1.0 layer definition passed InputKit's structural check.
- The GNOME window-raising code ran against Window Calls version 21 from extensions.gnome.org in a headless GNOME Shell 50.6 session. It found a real Ptyxis 50.1 window and a second app's window by PID, moved focus between them in both directions, and reported no window for an unknown PID.

## Not yet validated

- The kitty, WezTerm, Konsole and tmux drivers and the Hyprland, Sway, KDE Plasma and X11 window-raising paths were checked against each project's documentation and source, but not run against the real apps.
- Adding the 1.1.0 layer, with its layer lighting turned off and orange group color, to a device from Linux.
- The physical checks in the hardware acceptance list above: the lights as seen on the device, Agent Keys, the encoder and the joystick.
- Linux on arm64.
