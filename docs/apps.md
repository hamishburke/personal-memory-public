# Connecting your AI apps

Any app that supports MCP can read your facts and suggest new ones. None of them can approve a fact. There are two ways in, and which one an app uses depends on how it signs in.

| App | Address | How it signs in | Status |
|---|---|---|---|
| Claude, on the web, desktop and phone (Claude Duet uses the same connectors) | `HostedMcpUrl` | Your Google account, once [Google sign-in](web-access.md) is on | Supported |
| ChatGPT, where your plan has developer mode | `HostedMcpUrl` | Your Google account | Supported |
| Claude Code | `McpUrl` | An app key | Supported, and tried on a real deployment |
| Codex, Gemini CLI, Cursor, Antigravity, Hermes Agent, VS Code, or anything else that can add a remote MCP server with a header | `McpUrl` | An app key | Not tried yet. It's the same route as Claude Code. |
| An app that supports MCP only with its own sign-in, such as the Gemini app | | | Not supported yet. See below. |

## Apps with a key

Give each app its own key, so you can turn one off without touching the others:

```bash
npm run pm -- tokens new codex --scope mcp --save
```

Run `npm run deploy`, then add a remote MCP server in the app with:

- the `McpUrl` output (`npm run pm -- outputs`) as the address
- a header `Authorization` with the value `Bearer ` followed by the key

Each app sets this up a little differently, so check its own MCP guide. Where the app can read the key from an environment variable, use that, so the key stays out of its config file. The key is in `~/.config/personal-memory/tokens.json` under `mcp:<name>`. Copy it yourself rather than asking an assistant to print it.

For Claude Code, [the README](../README.md#deploy-to-aws) has a command that does this without showing the key.

The app runs wherever you run it, on your laptop or on a server in the cloud. It only needs to reach the address.

## Apps that sign in with Google

Claude and ChatGPT on the web can't send a key, so they sign in with your Google account instead. [web-access.md](web-access.md) sets that up. Connectors you add on claude.ai also show up in Claude's desktop and phone apps.

The sign-in only accepts Claude's and ChatGPT's return addresses (`src/web/access.ts`). Another app that signs in the same way, such as the Gemini app if it adds custom MCP servers, needs its return address added there. That's a small code change with tests, not a setting.

## Saving conversations

Your apps can also keep what you talked about, not just the facts:

- **Claude Code** saves each session itself, with a hook. See [the README](../README.md#claude-code-hook).
- **Any other coding assistant** that keeps its sessions in a file can send one with `node hooks/push-transcript.mjs --harness <name> --session-id <id> --file <path>`. Run it from the assistant's own end-of-session hook if it has one, or from a scheduled job.
- **Apps with no hooks**, such as Claude or ChatGPT on the web, can save a summary with the `log_session_summary` tool when you ask.

Transcripts need an ingest key, not an app key: `npm run pm -- tokens new <name>-hook --scope ingest --save`.

## Telling the app to use it

Connected apps don't always reach for your facts on their own. Copy the personal instructions from **Connections** on the dashboard into the app's own instructions or custom prompt, and start a new chat.
