# macOS validation

## Passed

- Claude Code 2.1.311 validated both manifests with `--strict`. The package check also verified the launcher, setup and status skills, local setup assets, and device layer identifiers.
- All 17 automated tests passed. They cover InputKit pairing and reconnection with a simulated server, per-key lighting, lifecycle state, stale-session protection, terminal and Claude Desktop detection, Claude Desktop key lifecycle and archive detection, per-terminal focus and New Chat scripts, Claude Desktop links, terminal error messages, and the complete first-run browser flow.
- The onboarding test verifies the setup claim once per layer type, one automatic authorization attempt, bearer-token and browser-origin enforcement, current device/profile confirmation, and that the CLI and desktop setup pages each write their own layer (Claude-CLI and Claude-Desktop).
- The package check validates both layers: shared controls, layer and group names, action references, and the Claude Desktop shortcuts.
- Two actual Claude Code CLI processes loaded the plugin and answered a local model fixture. Each supplied a distinct TTY, caused its own Agent Key to turn blue on a simulated Input server, and released its slot on exit.
- A separate macOS Terminal probe switched between two exact TTYs in both directions and restored the starting selection.
- Every focus and New Chat AppleScript compiled against the installed apps. The plugin's focus code switched by TTY from Terminal to iTerm2 3.7.7, to Ghostty 1.4.0, and back to Terminal, and typed input reached the focused iTerm2 and Ghostty sessions. New Chat opened a tab running `claude` in the existing iTerm2 window and the existing Ghostty window.

## Claude Desktop (Claude 4.29.0, Claude Code 2.1.309)

These were checked against the installed desktop app with temporary hooks, before the plugin code was written:

- Hooks from user settings and installed plugins run in local desktop Code sessions. Every event the plugin uses that came up fired: SessionStart, UserPromptSubmit, PreToolUse, PermissionRequest, PostToolUse, PostToolUseFailure, Stop and SessionEnd. Elicitation and StopFailure didn't come up.
- Hooks see `CLAUDE_CODE_ENTRYPOINT=claude-desktop` and `CLAUDE_CODE_HOST_SESSION_ID=local_…`. Each session runs in its own `claude` process without a TTY. Subagent events carry `agent_id`.
- `claude://code/continue?session=local_…`, followed by `open -b com.anthropic.claudefordesktop`, opened the exact session from the hook's ID and brought the app to the front. Without the second step the app stayed behind the terminal.
- `claude://code/new?folder=…` opened a new session in that folder.
- Archiving keeps the session file and sets `isArchived` about a second after SessionEnd reaches the hook; deleting removes the file; quitting the app ends every session's process with SessionEnd and leaves the files unchanged. The app also quits on its own for background updates.
- Pressing the CLI layer's keys in the app: Page Up/Down and Escape worked; Enter, Up/Down, Option+P, typed `/diff` and Space didn't. Cmd+Enter (approve), Cmd+Shift+I (model menu), Cmd+Shift+D (diff pane) and Cmd+D (dictation) worked when typed. Escape and the Deny button leave identical transcripts.

Not yet tested: the Claude-Desktop layer on a real device, and the plugin's own desktop code end to end.

## Hardware acceptance

Start a new Claude Code session with the real Input app running. Confirm that setup opens once, Input shows one authorization request, and `/worklouder:setup` reopens the page. Confirm the Claude Code layer on a target profile, then check the device's physical lighting and Agent Keys. Verify that the encoder sends Up, Down and Enter; the joystick switches sessions left and right; and joystick up and down send Page Up and Page Down. Repeat Agent Key and joystick switching with sessions in Terminal, iTerm2 and Ghostty open at once, including an iTerm2 split pane and a second Ghostty tab, and confirm New Chat opens in the selected session's app. Confirm Review Changes opens `/diff`, Approve sends Enter, the key beside Microphone opens New Chat, and Microphone sends Space after `/voice` is enabled. The simulated tests exercise these integration paths without changing the real device's profiles or pairing settings.

For Claude Desktop, add the Claude-Desktop layer from setup opened in a desktop Code session. With it selected, confirm that Cmd+Enter approves a permission prompt, Model picker opens the model menu, Review Changes toggles the diff pane and Microphone toggles dictation. Confirm that Agent Keys and the joystick switch between desktop and terminal sessions, that a desktop key keeps its color after quitting and reopening the app and reopens the session when pressed, that archiving a session frees its key within a few seconds, and that New Chat opens a new desktop session in the selected session's folder.
