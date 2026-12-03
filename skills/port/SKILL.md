---
name: port
description: Show or change the local port the Work Louder helper listens on.
disable-model-invocation: true
argument-hint: "[<number> | default]"
allowed-tools: Bash(${CLAUDE_PLUGIN_ROOT}/scripts/worklouder port:*)
---

Run `${CLAUDE_PLUGIN_ROOT}/scripts/worklouder port $ARGUMENTS` and report its output concisely.

- With no argument it shows the port in use and whether it is the default or set in port.json.
- With a number from 1024 to 65535 it saves that port. With `default` it goes back to the default port.
- Pass the argument through unchanged. Do not pick a port yourself, and do not edit port.json by hand.
