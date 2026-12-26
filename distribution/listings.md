# Directory submission kit

The repository contains a local stdio distribution and a separate self-hosted AWS option. No public demo endpoint is operated. Never submit the address, key or data of a personal deployment.

**Listing name** — Personal Memory

**Summary** — Local MCP memory with owner-reviewed facts, notes search and health queries. Run it on one computer or deploy the source in your own AWS account.

**Links** — [Project](https://github.com/hamishburke/personal-memory-public) · [Setup](https://memory.hamishburke.com/docs/try-it-locally.html) · [Privacy](https://memory.hamishburke.com/docs/ai-memory-privacy.html) · [Benchmark](https://memory.hamishburke.com/docs/recall-benchmark.html)

**Requirements** — Node 22 or newer, a dedicated absolute folder via PM_DATA_DIR, and a compatible stdio client. Version 0.2.0 adds a dashboard on your computer and terminal review. For 0.1.0 use the owner CLI from a matching source checkout. Local health queries can return individual samples. This is a single-owner proof of concept.

## Official MCP Registry

1. From a clean source checkout run `npm ci`, `npm run check`, then `npm run build:mcp`. The build creates a tarball and a desktop bundle (`.mcpb`) under dist from the same files. It checks them against an allowlist, runs the correction demo, starts the bundled server, calls a read-only tool and signs in to the dashboard. Inspect the tarball and third-party licences before release.
2. Confirm control of the npm scope and GitHub namespace in [server.json](server.json). Check the [registry requirements](https://modelcontextprotocol.io/registry/about) and bump both version fields together on subsequent releases. Rebuild if the manifest changes.
3. Only after owner approval, publish the reviewed tarball with public npm access. Check the published package’s mcpName and version against the manifest. With the official publisher installed, run `mcp-publisher login github` and `mcp-publisher publish` from this directory. Verify that the public registry returns the package before announcing it.

## Glama

Look up the public repository in [Glama](https://glama.ai/mcp/servers). Claim its listing using the repository owner’s GitHub account or submit the repository if it is absent. Check that the listed tools match the local package. Use a disposable folder for any inspection. Record the verified listing URL before adding a backlink.

## Awesome MCP Servers

Follow the [current contribution guide](https://github.com/punkpeye/awesome-mcp-servers/blob/main/CONTRIBUTING.md). It requires a Glama backlink. After verifying the listing and linking it from the project, propose this entry in alphabetical order in the memory section and mention the backlink in the PR.

- [hamishburke/personal-memory-public](https://github.com/hamishburke/personal-memory-public) 📇 🏠 ☁️ - Share owner-approved facts across MCP clients, search notes and query health summaries locally or in your own AWS account.

## Smithery

[Smithery’s registry](https://www.smithery.ai/future) uses direct connections. Request a listing only if the curated registry accepts the local package or source install. Use the description above and the installation guide. If a shared public URL is required, skip it. Do not provide a personal server address.
