# Connecting your AI apps

Any app that supports MCP can read your facts and suggest new ones. None of them can approve a fact. Apps connect in one of two ways: they sign in with your Google account, or they use a key.

| App | Address | How it connects |
|---|---|---|
| Claude on the web, desktop and phone, and Claude Duet | `HostedMcpUrl` | Signs in with Google |
| ChatGPT, on plans with developer mode | `HostedMcpUrl` | Signs in with Google |
| Apps on your computer that sign in to MCP servers: Claude Code, Codex, Gemini CLI, Cursor, VS Code and others | `HostedMcpUrl` | Signs in with Google, through your browser |
| Any app that can add a remote MCP server with a header: all of the above, Antigravity, Hermes Agent, apps on a server | `McpUrl` | A key |
| Another web app that signs in to MCP servers | `HostedMcpUrl` | Signs in with Google, once you list it (below) |

Signing in needs [Google sign-in](web-access.md) set up once. Keys work without it.

## Signing in with Google

Add `HostedMcpUrl` as a remote MCP server in the app, and choose OAuth if it asks. The app opens a sign-in page: check the app it names, sign in with the one Google account the store allows, and allow it.

- **Claude:** Settings → Connectors → Add custom connector. Connectors you add on claude.ai also show up in Claude's desktop and phone apps.
- **ChatGPT:** Settings → Apps → Developer mode, where your plan has it.
- **Apps on your computer** sign in through a return address on your own machine (`http://localhost:…` or `http://127.0.0.1:…`), so the code they're given can only reach a program on the computer where you signed in. The page calls it "an app on your computer". Allow it only when you've just started connecting an app yourself. These all share the label `desktop-app` in a fact's history.
- **Another web app:** add its exact return address to `deploy.config.json` under a name of your choice, and deploy. The app's own MCP guide gives the address.

```json
"oauthApps": { "cursor-web": "https://www.cursor.com/agents/mcp/oauth/callback" }
```

## Using a key

Give each app its own key, so you can turn one off without touching the others:

```bash
npm run pm -- tokens new codex --scope mcp --save
```

Run `npm run deploy`, then add a remote MCP server in the app with:

- the `McpUrl` output (`npm run pm -- outputs`) as the address
- a header `Authorization` with the value `Bearer ` followed by the key

Where the app can read the key from an environment variable, use that, so the key stays out of its config file. The key is in `~/.config/personal-memory/tokens.json` under `mcp:<name>`. Copy it yourself rather than asking an assistant to print it. For Claude Code, [the README](../README.md#deploy-to-aws) has a command that does this without showing the key.

The app can run anywhere, on your laptop or on a server in the cloud. It only needs to reach the address.

## Saving conversations

- **Claude Code** saves each session itself, with a hook. See [the README](../README.md#claude-code-hook).
- **Any other coding assistant** that keeps its sessions in a file sends one with `node hooks/push-transcript.mjs --harness <name> --session-id <id> --file <path>`. Run it from the assistant's own end-of-session hook if it has one, or from a scheduled job.
- **Apps with no hooks**, such as Claude or ChatGPT on the web, save a summary with the `log_session_summary` tool when you ask.

Transcripts need an ingest key, not an app key: `npm run pm -- tokens new <name>-hook --scope ingest --save`.

## Telling the app to use it

Connected apps don't always reach for your facts on their own. Copy the personal instructions from **Connections** on the dashboard into the app's own instructions, and start a new chat.
