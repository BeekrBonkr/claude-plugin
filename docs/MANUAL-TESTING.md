# Manual testing

`npm test` and `npm run validate` check the code with a simulated Input app. They can't press real keys,
drive real terminals through AppleScript, or quit Claude Desktop. Run this checklist with the real Input app
and device before a release, and after a Claude Code, Claude Desktop or terminal update.

While testing, `scripts/worklouder status` shows what the helper sees: Input's state, the device, each
Agent Key's session, state and app, the last key action, and which layers are added.

## Before you start

- Install the plugin and open the Input app with a supported device connected.
- To test first-run setup, start from a clean data folder: quit Claude Code and Claude Desktop, then delete
  `~/Library/Application Support/Work Louder/Claude Code/settings.json`. This removes the pairing too.

## Terminal

| # | Do | Expect |
|---|---|---|
| T1 | Start `claude` in Ghostty, Terminal or iTerm2 | First-run setup opens once, for the **Claude-CLI** layer. Status shows `Input: connected` and the device. |
| T2 | Pair if asked, then click **Install Claude Code CLI layer** and approve in Input | Input shows one authorization request at most. Status shows `Claude-CLI layer: added`. `/worklouder:setup` reopens the page. |
| T3 | Select the Claude-CLI layer on the device | The session's key is white (idle). The other keys are off. |
| T4 | Send a prompt that needs permission, such as "run `ls`" | The key goes blue, amber at the permission prompt, blue after approving, green when done. A question from Claude (AskUserQuestion) also turns it amber. |
| T5 | Open a second session and press each Agent Key | The matching tab comes forward and its key pulses. |
| T6 | Move the joystick left and right | It steps through the sessions and wraps around. |
| T7 | Select a session and press New Chat | A tab opens in the same app and folder running `claude`, and takes the next free key. Terminal opens a window instead. |
| T8 | Type `/exit` in a session | Its key goes dark at once and the other sessions move up. |
| T9 | Use the layer's plain keys | Encoder: Up/Down in a menu, Enter on press. Joystick up/down: Page Up/Down. Approve: Enter. Decline: Esc. Review Changes: `/diff`. Model: the model menu. Microphone: Space, once `/voice` is enabled. |
| T10 | Open sessions in Terminal, iTerm2 and Ghostty at once, including an iTerm2 split pane and a second Ghostty tab | Agent Keys and the joystick switch between all of them. New Chat opens in the selected session's app. |

## Linux

Run T1 to T4, T6, T8 and T9 above in any Linux terminal, then these. Use a desktop from the table in the README's Linux section, with its tool installed.

| # | Do | Expect |
|---|---|---|
| L1 | Start `claude` in a terminal | Setup opens in the default browser. Status shows the session as `pts/N (window only)`. The data folder is `~/.local/share/work-louder/claude-code`. |
| L2 | Open a second terminal window with `claude`, focus another app, and press each Agent Key | The matching terminal window comes forward. |
| L3 | Press New Chat in a terminal outside those in L4 | Nothing opens; status says to start `claude` in a new tab yourself. |
| L4 | In kitty, WezTerm, Konsole or Ghostty, open two tabs with `claude`, then press each Agent Key and New Chat | The exact tab comes forward and the window is raised. New Chat opens a tab in the same window and folder running `claude`. |
| L5 | On GNOME Wayland, disable Window Calls and start a new session | Status shows the session as `(lights only)`. |
| L6 | Start `claude` in two tmux windows, detach one client and attach it to another tmux session, then press each Agent Key and New Chat | The pane is selected and its terminal comes forward; a client is switched to the session when none showed it. New Chat opens a tmux window running `claude`. In kitty, WezTerm, Konsole or Ghostty, the client's tab is selected too. |
| L7 | With no Node.js 22.4 or later on PATH, delete the data folder's `runtime` and run `/worklouder:status` | It reports the download, then the `linux-x64` (or `linux-arm64`) Node.js is installed and used. |

## Claude Desktop

Keep a terminal session open, so you can check that both kinds of session share the keys.

| # | Do | Expect |
|---|---|---|
| D1 | Open Claude Desktop and a Code session in a project folder, without sending anything | No key lights up. |
| D2 | Send the first prompt | The session takes a key. First-run setup opens once, for the **Claude-Desktop** layer. |
| D3 | Click **Install Claude Code Desktop layer**, approve in Input, select the layer on the device, and send a prompt that needs permission | Status shows `Claude-Desktop layer: added`. The key goes blue, amber, then green. |
| D4 | Press the desktop session's Agent Key, a terminal session's key, then use the joystick | Claude Desktop comes forward on that exact session; the terminal tab comes forward. The joystick moves across both. |
| D5 | Use the layer's keys in the app | Approve: Cmd+Enter accepts a permission prompt. Decline: Esc. Model: the model menu. Review Changes: the diff pane. Microphone: dictation. Joystick up/down: scrolling. |
| D6 | Select a desktop session and press New Chat | A new desktop session opens in the same folder, with no dialog. It takes a key on its first prompt. From a session without a project folder, the new-session page opens with no folder. |
| D7 | Quit Claude Desktop (Cmd+Q) | The desktop keys stay with their colours. Status shows `Claude Desktop (stopped)`. |
| D8 | With the app closed, press a desktop session's key, then send that session a prompt | The app opens on that session. After the prompt, status no longer shows it as stopped. |
| D9 | Archive one desktop session and delete another | Each key goes dark within about 7 seconds. Other desktop sessions keep theirs. |

## Last full run

Update this when you finish a run.

- **Date:** 2026-12-03, on the `feat/desktop-sessions` branch after the source restructure.
- **Versions:** Claude Code 2.1.334 (CLI and Claude Desktop), Ghostty, Terminal, Codex Micro.
- **Result:** every step passed except T10 in iTerm2, which wasn't installed.
