# Personal Memory for local MCP clients

Use Node.js 22 or newer. Set `PM_DATA_DIR` to an absolute path to a new private folder. Run the installed `personal-memory-mcp` executable as a stdio server. It needs no API key or AWS account. Check the connection by asking for `get_context`.

The server can write permanent suggestions and summaries. Apps connected to the same folder can read approved facts, shared notes and individual local health readings. An app may pass results to its provider. Only use clients you trust. Keep real records out of test folders.

To approve a suggestion, use the [owner CLI from the source checkout](https://memory.hamishburke.com/docs/try-it-locally.html#owner) with the same absolute `PM_DATA_DIR`. Only the owner can approve. Leave off `--aws`.

[Source and licence](https://github.com/hamishburke/personal-memory-public) · [Remote deployment](https://memory.hamishburke.com/setup.html)
