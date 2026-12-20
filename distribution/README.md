# Personal Memory for local MCP clients

An assistant suggests a fact. You can correct it before another assistant finds it in a search. Run the server on Node.js 22 or newer without AWS, a model subscription or an API key.

## Try a correction

```sh
npx -y @hamishburke/personal-memory-mcp@0.2.0 demo
```

Two MCP clients share a temporary folder. A scripted owner changes a window seat to an aisle seat, then retracts the preference. The demo checks each result, ignores your configured store and removes the sample folder.

## Connect your own app

In your client's MCP configuration, replace the example path with a dedicated, private absolute folder. Give each app its own caller label. Use the same folder to share memory.

```json
{
  "mcpServers": {
    "memory": {
      "command": "npx",
      "args": ["-y", "@hamishburke/personal-memory-mcp@0.2.0"],
      "env": { "PM_DATA_DIR": "/absolute/private/folder", "PM_CALLER": "desktop" }
    }
  }
}
```

Ask the app to use `propose_fact` for a fictional preference. In your own terminal, use the same folder to review it.

```sh
PM_DATA_DIR="/absolute/private/folder" npx -y @hamishburke/personal-memory-mcp@0.2.0 review
```

Check the evidence and any replacement. Choose approve, edit and approve, reject or skip. Type `yes` to confirm a decision. Ask another connected app to call `search_memory` with a word in the approved statement.

## Before using real records

Approval applies to facts. Suggestions, summaries and decision history persist even after rejection or correction. Connected apps can also read shared notes and individual local health readings. An app may send results to its provider. Only connect trusted apps. Caller labels and the terminal prompt cannot protect files from software with access to your account.

[Source and licence](https://github.com/hamishburke/personal-memory-public) · [Remote deployment](https://memory.hamishburke.com/setup.html)
