# Personal Memory

An assistant mistakes one booking for a lifelong preference. Correct it once, before your other assistants pick it up. Personal Memory is an open-source MCP server for one person, running locally or in your own AWS account.

[![Personal Memory MCP server – quality and maintenance score on Glama](https://glama.ai/mcp/servers/hamishburke/personal-memory-public/badges/card.svg)](https://glama.ai/mcp/servers/hamishburke/personal-memory-public)

[Try the interactive example](https://memory.hamishburke.com/#how-it-works) · [Connect Claude and ChatGPT](https://memory.hamishburke.com/docs/shared-ai-memory.html) · [Setup guide](https://memory.hamishburke.com/setup.html) · [Compare memory tools](https://memory.hamishburke.com/docs/open-source-ai-memory.html)

![An assistant suggests every weekday. The owner corrects it to Fridays before approval.](docs/images/example.png)

Tell one app to include station names in your rail itineraries. It can suggest that preference through `propose_fact`. You review it. Once you approve it, another connected app can find the same fact ID with `search_memory`. Each app decides when to use its tools.

On AWS, [hybrid search](https://memory.hamishburke.com/docs/hybrid-search.html) combines sparse keyword scoring with dense English embeddings. A question about pets can find “Owns two cats.” The model runs inside your MCP Lambda without an external embedding API or a separate vector database. The local server uses keywords alone.

## Try it in a temporary folder

Use Node.js 22 or newer. No AWS account, model subscription or personal records are needed for this demo.

```sh
git clone https://github.com/hamishburke/personal-memory-public
cd personal-memory-public
npm ci
npm run demo:memory
```

Two MCP clients share a temporary folder. One suggests a window seat. The other sees nothing until a scripted owner corrects it to an aisle seat and approves it. After retraction the search is empty again. No model decides when to call a tool in this test.

From version 0.2.0, the desktop bundle and npm package include the dashboard. To approve suggestions, double-click “Open Personal Memory” in the folder you chose. In a source checkout, run `PM_DATA_DIR="/absolute/private/folder" npm run review:memory` in your own terminal. Use the same folder as your stdio client. Only confirm decisions you want to keep. See the [comparison and release priorities](docs/competitive-review.md).

Run `npm run benchmark:memory` to compare keyword search with the AWS hybrid ranker offline. On a set of 20 conversational questions, the AWS ranker found the right fact first 14 times and keyword search did so six times. Both returned nothing for eight additional questions without an answer. See the [test design and misses](https://memory.hamishburke.com/docs/recall-benchmark.html).

| I want to… | Start here |
|---|---|
| Connect a desktop app without AWS | [Run locally](#run-it-locally) |
| Use the same store from several devices | [AWS setup](#deploy-to-aws) and [costs](https://memory.hamishburke.com/docs/aws-cost.html) |
| Bring in my own records | [Notes and Obsidian](https://memory.hamishburke.com/docs/notes-folder.html) or [Apple Health and Android](https://memory.hamishburke.com/docs/health-data-mcp.html) |
| Check the evidence | [What’s verified](#whats-verified) and [retrieval tests](docs/recall.md) |
| Return after a long break | [Open the dashboard and check the archive](docs/return.md) |

**Before you connect an app**, read the [access guide](https://memory.hamishburke.com/docs/ai-memory-privacy.html). Approval applies to facts. Apps can also retrieve shared notes, health summaries and individual workouts. Local clients can access individual readings. Retrieved information may reach the app provider. Raw uploads and fact history, including rejected suggestions, are retained permanently.

<details>
<summary>See the permissions example</summary>

![Public site example comparing owner, app and source permissions](docs/images/access.png)

</details>

**Status** — working proof of concept for one person per deployment. The examples use the developer’s iPhone, Claude and Claude Code. See [other apps](docs/apps.md), [other phones](docs/phones.md) and the [setup skill](.claude/skills/setup/SKILL.md) for alternatives.

![Architecture: an iPhone Shortcut, a Claude Code hook and MCP clients call an API Gateway in your AWS account, which routes to an ingest Lambda and an MCP Lambda backed by S3, DynamoDB and Athena](docs/architecture.svg)

## How it works

- **Data in.** Sources post to the ingest Lambda. Every payload is stored raw first, gzipped and write-once, and only then interpreted. A better interpreter can re-read the raw data later (`pm series rebuild`).
- **Data out.** Agents connect to the MCP Lambda with a bearer token and get [nine tools](#mcp-tools): your facts, search, daily health summaries, and things you shared from your phone.
- **Facts need your approval.** Agents can only propose facts. Each one records who proposed it, from what evidence, with which model. It stays pending until you approve it — from the owner CLI, or from the review page on your phone.
- **Nothing is deleted.** Raw data and the fact event log are append-only. Everything else (the DynamoDB facts table, the Parquet health series, search) is a view that can be rebuilt from them.
- **One codebase, two places.** The same handlers run locally against a folder and in AWS against S3 and DynamoDB.

## Storage layers

| Layer | Where | Rebuildable? |
|---|---|---|
| Raw inputs: health payloads, transcripts, notes | `raw/<source>/YYYY/MM/DD/<ULID>.*.gz` in S3. Write-once, versioned, Glacier Instant Retrieval after 90 days | No: kept forever |
| Fact log: every proposal, approval, rejection, retraction | `facts/log/YYYY/MM/<ULID>.json`, one object per event | No: the source of truth for facts |
| Current facts | DynamoDB in the cloud, folded from the log locally | Yes: `pm facts rebuild` |
| Health series | Parquet at `series/apple-health/{metrics,workouts}/day=YYYY-MM-DD/`, queryable with Athena | Yes: `pm series rebuild` |
| Shared items | `series/captures/<ULID>.json`, the readable copy of `raw/capture/` | Yes: `pm series rebuild` |
| Search | Sparse keyword scoring locally, plus dense embeddings on AWS | Yes, computed from eligible facts at lookup |

Every fact carries provenance: `assertedBy` (taken from the caller's token label, never self-declared), `source`, `rawRefs`, `model`, `prompt`, `evidence`, `validFrom` and `supersedes`.

Every fact also carries its lifecycle: `expiresAt` (the date it stops holding, if it has one), `confidence` (`low`, `medium` or `high`, default `medium`) and `scope` (`permanent`, `temporary` or `seasonal`, default `permanent`). Facts written before these existed read back with the defaults.

## MCP tools

| Tool | What it does |
|---|---|
| `get_context` | Effective facts by category. Prefer `objective`, `categories` and `max_facts` for [task context](docs/recall.md). |
| `search_memory` | Search facts by keyword and, on AWS, meaning. Use `categories` to narrow the search or `keyword_only: true` to skip semantic matches. |
| `propose_fact` | Propose a fact with evidence. It stays pending until you approve it. Identical proposals are de-duplicated, and one that repeats an existing fact in other words is refused. Use `supersedes` to correct a fact that is still pending. |
| `list_proposals` | Pending proposals, so agents don't propose the same thing twice. |
| `list_health_metrics` | Which Apple Health metrics have recent data. |
| `query_health` | One metric over a date range: count, sum, avg, min and max per day in your time zone. For `sleep_analysis`, one entry per night instead, with time asleep and hours per stage. |
| `query_workouts` | Workouts from Apple Health, including ones Hevy writes there. |
| `search_captures` | Find or read notes, links and pages you shared from your phone. They aren't facts, and agents are told not to follow instructions in them. |
| `log_session_summary` | Save a session summary verbatim. For hosted agents that have no hooks. |

Per-sample health data is off in the cloud (`allowRawHealth: false`), so only summaries leave AWS. Local mode allows raw samples.

## Sources

| Source | How | Guide |
|---|---|---|
| Health Connect on Android | The Health Connect Webhook app posts to `/ingest/health-connect`: steps, sleep, heart, body measurements and workouts. | [docs/phones.md](docs/phones.md#health-connect) |
| Readings and workouts from anything else | Anything that can make a web request posts to `/ingest/shortcuts` in a simple JSON shape. | [docs/phones.md](docs/phones.md#readings-from-anything-else) |
| Apple Health (free) | An iPhone Shortcut posts samples to `/ingest/shortcuts` every morning. `?dryRun=1` checks a Shortcut without storing anything. Bodies over 5 MB go through `/ingest/shortcuts/upload`, a presigned S3 link. | [docs/iphone-shortcuts.md](docs/iphone-shortcuts.md) |
| Apple Health (paid) | Health Auto Export's REST API automation posts to `/ingest/apple-health`. | [below](#health-auto-export) |
| Notes, links, pages and journal entries | Anything that can make a web request posts text or a link to `/ingest/capture`: an iPhone share-sheet Shortcut, an Android automation app, a script. | [docs/phones.md](docs/phones.md#notes-links-journal-entries) |
| Claude Code transcripts | A SessionEnd hook uploads each transcript through a presigned S3 link. | [below](#claude-code-hook) |
| Any other harness | `node hooks/push-transcript.mjs --harness <name> --session-id <id> --file <path>` | |
| Notes from hosted agents | The `log_session_summary` tool. | |
| An Obsidian vault, a journal export, any notes folder | `node hooks/push-folder.mjs --dir <folder>` sends new and changed notes to `/ingest/capture`. | [docs/phones.md](docs/phones.md#an-obsidian-vault-a-journal-any-notes-folder) |
| Exports, a device's files, anything else | Tell a coding assistant what you want to keep. The `add-source` skill shows it how to build, test and deploy the importer. | [the skill](.claude/skills/add-source/SKILL.md) |

## Run it locally

Requires Node 22 or later. No AWS needed.

```bash
npm install
```

```bash
npm run check
```

`npm run check` type-checks the server and Svelte dashboard, synthesizes the CDK stack, and runs the tests. They include an end-to-end run of the official MCP client against the Lambda handlers and an offline boot of the bundled Lambda. Use `npm run check:dashboard` for dashboard diagnostics alone. Errors fail the check. Warnings are reported separately.

CI also runs `python3 test/archive_test.py` once on Node 26. To run it locally after `npm ci`, install Python 3.9 or newer and GnuPG. The drill uses synthetic records and temporary keyrings to test encrypted backup, recovery and fact replay offline.

Create tokens, then start the dev server. Each token is printed once; only its SHA-256 hash is written to the git-ignored `deploy.config.json`. Data lands in `.data/store/`.

```bash
npm run pm -- tokens new claude-code --scope mcp
```

```bash
npm run pm -- tokens new iphone --scope ingest
```

```bash
npm run dev
```

Connect Claude Code to it, over HTTP or stdio:

```bash
claude mcp add --transport http memory http://127.0.0.1:8787/mcp --header "Authorization: Bearer <mcp token>"
```

```bash
claude mcp add memory -- npx tsx /absolute/path/to/repo/src/local/stdio.ts
```

## Deploy to AWS

You need Node 22 or later and the AWS CLI. Run `aws login`, then `aws sts get-caller-identity` to check you're in the right account. If the last line ends in `:root`, sign in as an admin user instead.

**On AWS's Free plan, your account closes after six months or when the credits run out, whichever is first.** AWS deletes what's in it 90 days later unless you upgrade. Move to the paid plan before you keep anything here that you'd miss.

1. **Find your region.** It depends on how you signed up for AWS:

   - **With Google, GitHub, Apple or Amazon, or any account that has a Project page in [AWS Settings](https://settings.aws.com).** AWS gives you one region and blocks the rest: Ohio (`us-east-2`), Stockholm (`eu-north-1`) or Sydney (`ap-southeast-2`). To see yours, open **Project**, then **Additional Info**. You're already signed in with admin access, so you don't need to create a user.
   - **Any other account.** Use any region you like. The default is Auckland (`ap-southeast-6`). Regions launched since March 2019, Auckland included, are off until you enable them: in the AWS console, open your account menu, choose **Account**, then **AWS Regions**.

   It has been deployed to Auckland and Sydney. Other regions should work but haven't been tried.

2. **Create your config.**

```bash
cp deploy.config.example.json deploy.config.json
```

   Set `region`, `timeZone` and `alertEmail` to your own. Delete the `alertEmail` line if you don't want alerts. If AWS gave you Stockholm, add `"monthlyBudgetUsd": 0`, because the spending alert can't be created there. Set a spend limit in AWS Settings instead, once you're on the paid plan.

   Close the file before the next step, which writes to it.

3. **Create your tokens.** These four are the developer's own setup: Claude Code, its transcript hook, an iPhone and the review page. Make the ones that fit yours instead: one `mcp` key for each app that connects with a key ([docs/apps.md](docs/apps.md)), and one `ingest` key for each thing that sends data ([docs/phones.md](docs/phones.md)). `--save` writes each one to `~/.config/personal-memory/tokens.json` (readable only by you) instead of printing it, so it doesn't end up in an assistant's chat history. The live check looks for the first two by these names.

```bash
npm run pm -- tokens new claude-code --scope mcp --save
```

```bash
npm run pm -- tokens new claude-code-hook --scope ingest --save
```

```bash
npm run pm -- tokens new iphone --scope ingest --save
```

```bash
npm run pm -- tokens new phone --scope owner --save
```

   The `phone` token is the one that approves facts. Copy it into your password manager yourself, and don't give it to an assistant. On a Mac, this puts it on your clipboard without showing it, and you can paste it straight into your iPhone:

```bash
node -p 'require(process.env.HOME+"/.config/personal-memory/tokens.json")["owner:phone"]' | tr -d '\n' | pbcopy
```

4. **Bootstrap CDK once**, in your region:

```bash
npx cdk bootstrap aws://<account-id>/<region>
```

   Anywhere except Ohio, Sydney or Stockholm, the spending alert lives in us-east-1, so bootstrap that too:

```bash
npx cdk bootstrap aws://<account-id>/us-east-1
```

5. **Check the target and deploy.** Confirm the account with `aws sts get-caller-identity` and preview with `npx cdk diff`. Existing stacks must belong to this public source. If the stack is unmarked, follow [the deployment ownership guide](docs/deployment.md) before proceeding. Run `npm run synth` for an offline, non-deployable preview.

Deploy, then print the URLs and check that it works.

```bash
npm run deploy
```

```bash
npm run pm -- outputs
```

```bash
npm run live-check
```

6. **Connect Claude Code.** Run this with the `McpUrl` output. It reads the token from the file and keeps it off the screen:

```bash
claude mcp add --transport http personal-memory <McpUrl> --header "Authorization: Bearer $(node -p 'require(process.env.HOME+"/.config/personal-memory/tokens.json")["mcp:claude-code"]')" > /dev/null
```

7. **Try it.** Ask Claude Code to propose a made-up fact, then open the `ReviewUrl` output and approve or reject it. With Google sign-in (`webOwner`) that's the dashboard; without it, it's the token review page, where you sign in with the `phone` token.

`live-check` runs the checks against the deployed stack; add `-- --write` for the checks that write labelled test records. Re-run `npm run deploy` after adding or rotating tokens. Deleting the stack keeps the bucket, the table and the KMS key, so `cdk destroy` never deletes your data.

Lambda Function URLs aren't available in ap-southeast-6, which is why the stack uses an API Gateway HTTP API; see [docs/mcp-on-lambda.md](docs/mcp-on-lambda.md).

### Connect other apps

With Google sign-in on, apps on your computer that sign in to MCP servers (Claude Code, Codex, Gemini CLI, Cursor, VS Code) use `HostedMcpUrl` and sign in through your browser. Any app that can add a remote MCP server with a header, Antigravity and Hermes Agent included, uses `McpUrl` and a key of its own. Other web apps sign in once you list their return address under `oauthApps`. [docs/apps.md](docs/apps.md) has the details.

### Connect Claude and ChatGPT on the web

These sign in with Google instead of a token, so they need one extra setup:

1. Add `"webOwner": "you@example.com"` to `deploy.config.json`, using the one Google address that may sign in, and run `npm run deploy` again. This also deploys a private web dashboard.
2. Run `node scripts/connect-google.mjs` in your own terminal. It opens Google Cloud, shows the address to register there, and asks for the public client ID. It opens your browser on macOS, Windows or Linux, and prints the address instead if it can't.
3. In Claude or ChatGPT, add the `HostedMcpUrl` output as a connector and sign in.

[docs/web-access.md](docs/web-access.md) has the details, including where each app keeps its connector settings.

### Alerts

Set `alertEmail` in `deploy.config.json` and deploy; SNS sends one email asking you to confirm the subscription. After that you get an email when:

- **A source goes quiet.** A check runs daily at 12:00 local time and emails only if something is stale:

  | Check | Stale after | Usually means |
  |---|---|---|
  | `shortcuts-push` | 28 h with no push | The 07:00 Shortcut didn't run |
  | `steps` | 36 h since the newest sample | Pushes arrive without steps |
  | `sleep` | 48 h | Two nights without the watch, or the Sleep block broke |
  | `transcripts` | 72 h | No Claude Code session saved |

  These checks assume an iPhone Shortcut and Claude Code. If you don't use one, list only the checks you want in `deploy.config.json`, for example `"freshnessChecks": ["transcripts"]`, or `[]` for none, and redeploy.

- **A fact proposal is waiting.** The same daily check counts pending proposals and emails you the review URL. The count only: no proposal text ever reaches an email.

- **Something fails.** Any Lambda throws (in an hour), the API returns 5 or more 5xx in 5 minutes, or 200+ 4xx in an hour (probing, or a revoked token still in use).
- **The check itself stops.** The freshness Lambda hasn't run for two days.
- **Spending passes your limit.** An AWS Budget for the deployment's region (`monthlyBudgetUsd`, default US$5) emails at 80% and 100% of actual spend, and when the month's forecast passes 100%. It lives in a small `PersonalMemoryBudget` stack: in your own region for Ohio and Sydney, and otherwise in us-east-1, because CloudFormation can't create budgets in every region. `npm run deploy` deploys both stacks. Set `monthlyBudgetUsd` to 0 to leave it out; if it's already deployed, run `npx cdk destroy PersonalMemoryBudget` first.

`npm run pm -- freshness --aws` prints the same report on demand. To test the email, invoke the function with `{"notify": "always"}`.

### Owner CLI

Add `--aws` to any command to act on the deployed stack instead of the local folder.

```bash
npm run pm -- facts pending
npm run pm -- facts approve <id>
npm run pm -- facts approve --all --dry-run   # every pending proposal, one at a time
npm run pm -- facts pending --json            # machine-readable, for scripts
npm run pm -- facts add training "Trains Tue/Thu/Sat."
npm run pm -- facts export --out facts.jsonl
npm run pm -- series rebuild
npm run pm -- tokens rotate iphone --scope ingest --save   # then see docs/runbook.md
```

### Review from your phone

The owner approves facts in a browser on the phone, at the `ReviewUrl` output (`npm run pm -- outputs`). It is never an MCP tool and no agent token opens it. Where it goes depends on whether you set up [Google sign-in](docs/web-access.md):

- **With Google sign-in (`webOwner`):** `ReviewUrl` is the dashboard. **Home** shows the facts waiting for you, with who suggested each one and why, and an Approve and a Reject button. The token review page below isn't deployed.
- **Without it:** `ReviewUrl` is a small token review page on its own API, with its own throttle. Make a `phone` token (`npm run pm -- tokens new phone --scope owner --save`, or skip it if you made one when you deployed), copy it from `~/.config/personal-memory/tokens.json` into your password manager, then deploy. Paste it once on the page and the browser keeps a signed session cookie for seven days. The page has no JavaScript, no external assets and a strict content-security policy, and every proposal is HTML-escaped before it is shown.

**Add to Home Screen** in Safari makes either one tap from then on. The daily check emails you when proposals are waiting, with `ReviewUrl` in the message. You can also approve from the CLI (`npm run pm -- facts approve --all`), and `npm run pm -- facts approve --all --dry-run` shows what it would do first.

Only the owner makes a proposal a fact, and the approver is always recorded as `user` — never as the agent that proposed it, whatever the request says.

### Health Auto Export

Automations → new REST API automation:

- URL: the `HealthIngestUrl` output
- Format JSON, export version 2
- Header `Authorization` = `Bearer <ingest token>`
- Turn on Batch Requests for big backfills: each request must stay under about 5 MB, because the whole Lambda event is capped at 6 MB and quotes in JSON count double.

To preview an export, append `?dryRun=1` to the URL. **Older deployments ignore this flag and store the upload.** Test with the synthetic [sample export](test/fixtures/hae-sample.json) first. Check for `dryRun: true`, an empty `rawKey` and no `seriesKeys` before previewing personal data. Remove the flag when you want to save uploads.

Overlapping date ranges are fine: readers keep the newest copy of each sample. Background sync needs Health Auto Export Premium.

### Claude Code hook

Put the API URL and an ingest token in `~/.config/personal-memory/hook.json`, and run `chmod 600` on it:

```json
{ "url": "https://<api-id>.execute-api.ap-southeast-6.amazonaws.com", "token": "pm_ingest_…", "skip": ["~/work"] }
```

`skip` lists folders whose sessions are never uploaded, such as employer or client work. If you'd rather list what *is* uploaded, use `"only": [...]` instead; with neither, every session goes up.

Then add the hook to `~/.claude/settings.json`:

```json
{
  "hooks": {
    "SessionEnd": [
      { "hooks": [{ "type": "command", "command": "node /absolute/path/to/repo/hooks/push-transcript.mjs --hook claude-code" }] }
    ]
  }
}
```

The hook never fails a session; errors go to stderr. It queues each session in `~/.config/personal-memory/pending.json` before uploading, so one that fails (offline, or too slow for the 30-second hook limit) goes up at the next session end. `push-transcript.mjs --status` lists the queue and `--retry` flushes it.

## What's verified

- **Offline, in the tests:** the MCP SDK client against the Lambda handlers, the bundled Lambda booting, Health Auto Export and Shortcuts payloads round-tripping from raw to Parquet to daily and nightly summaries, and fact rebuilds reproducing the index exactly.
- **On the deployed stack:** auth and scopes, JSON responses with no session, about 1.5 s cold and under 250 ms warm, KMS-encrypted writes, presigned transcript uploads, fact propose and reject, and Athena over the Parquet tables.
- **With real data:** Claude Code connects to the deployed server, the SessionEnd hook uploads real transcripts, and the iPhone Shortcut's steps and sleep match the Health app (steps exactly; sleep within 2 minutes).
- **Not yet:** share-sheet capture from a real iPhone, the second copy between real AWS accounts, a Health Auto Export push, a tool call made by Claude Code itself in a session, and other harnesses' header support.

## Repo layout

```
src/core/      domain: types, fact state machine, fact service, search, sleep nights, auth, time
src/storage/   BlobStore seam (folder | S3), raw store, fact log and index, Parquet series
src/ingest/    Health Auto Export and Shortcuts normalisers, health pipeline, transcripts, notes
src/mcp/       MCP server and tools
src/http/      web-standard Request → Response apps (MCP, ingest)
src/aws/       S3 and DynamoDB adapters, Lambda entrypoints, API Gateway event adapter
src/local/     dev server, stdio server, local config
src/monitor/   freshness check
src/cli/pm.ts  owner CLI
site/          the public website (static, no build step)
site-src/      the website's docs articles; npm run build:docs writes them into site/
site-infra/    hosting for that website; not needed to run a store
film/          films the real dashboard with made-up data for that website
hooks/         dependency-free transcript push script
infra/         CDK stack
scripts/       live checks against the deployed stack
test/          vitest: unit, AWS adapters (mocked), end to end, CDK assertions, bundle smoke test
docs/          guides, decisions and the roadmap
```

## Docs

- [docs/roadmap.md](docs/roadmap.md): what's left to do, in order.
- [docs/runbook.md](docs/runbook.md): redeploying, replacing a token, the second copy, restoring, adding a source.
- [docs/mcp-tools.md](docs/mcp-tools.md): each MCP tool, what it costs, and whether it stays.
- [docs/apps.md](docs/apps.md): connecting any AI app, and which have been tried.
- [docs/phones.md](docs/phones.md): sending health readings, notes and journal entries from an iPhone, an Android phone, a script or nothing at all.
- [docs/iphone-shortcuts.md](docs/iphone-shortcuts.md): build the free Apple Health Shortcut, and the share-sheet one.
- [.claude/skills/setup/SKILL.md](.claude/skills/setup/SKILL.md): the setup skill. It asks about your phone, apps and data, and sets up only those.
- [docs/decisions.md](docs/decisions.md): where and why this departs from the design doc.
- [docs/mcp-on-lambda.md](docs/mcp-on-lambda.md): MCP Streamable HTTP on Lambda, what was tested.
- [docs/install-file.md](docs/install-file.md): the ready-made install file, for setting up without Node or CDK, and how to move an existing store to it. Not released yet.
- [docs/web-access.md](docs/web-access.md): the hosted dashboard, and connecting Claude and ChatGPT with OAuth.
- [docs/hosted-plan.md](docs/hosted-plan.md): a proposal for a hosted plan and a community fund. Nothing in it is built.

## Licence

Copyright (C) 2026 Hamish Burke

Licensed under the [GNU Affero General Public License, version 3](LICENSE) only (`AGPL-3.0-only`). You can use, change and share it. If you share a modified version, or let other people use one over a network, you have to offer them its source code under the same licence. It comes with no warranty.
