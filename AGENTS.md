# personal-memory: notes for coding agents

A personal memory store in one person's own AWS account (ap-southeast-6, Auckland, by default), read by agents over MCP. The README covers what it is; this file covers how to work on it safely. It's written for any harness. Claude Code reads it through `CLAUDE.md`.

## Commands

| What | Command |
|---|---|
| Project check | `npm run check` (type-check the server and Svelte dashboard, `cdk synth`, then tests including the bundled Lambda) |
| Dashboard diagnostics only | `npm run check:dashboard` |
| Offline encrypted archive drill | `python3 test/archive_test.py` after `npm ci` (Python 3.9+ and GnuPG, also run in CI on Node 26) |
| Tests only | `npm test`, or `npx vitest run test/<file>.test.ts` |
| Local server on 127.0.0.1:8787 | `npm run dev` |
| Owner CLI | `npm run pm -- <command>`; add `--aws` to act on the deployed stack |
| Review proposals | Open the `ReviewUrl` output: the dashboard with `webOwner`, otherwise the token review page (`npm run pm -- tokens new <label> --scope owner --save`) |
| Build the ready-made install file | `npm run build:release`, then see `docs/install-file.md` |
| Deploy | `npm run deploy`, then `npm run live-check` |

Run `npm run check` before every commit. A change isn't done until it passes.

## Invariants: never break these

1. **Raw data is never deleted or overwritten.** Everything under `raw/` and `facts/log/` is written with `ifNoneMatch: true`. `BlobStore.delete` refuses anything outside `series/`. No Lambda gets an `s3:Delete*` permission, and `test/stack.test.ts` checks that.
2. **Derived data must be rebuildable from raw.** The Parquet series, the DynamoDB facts table and search are views. If you change a normaliser, bump its version constant, and make sure `pm series rebuild` (or `pm facts rebuild`) gives the right answer from raw alone.
3. **Agents only propose facts.** No MCP tool may approve, assert or retract. `assertedBy` comes from the token label, never from the request. The owner approves on the dashboard behind Google sign-in (`webOwner`), or, without it, on the token review page, a separate API with its own `owner` token scope. A store in a local folder has its own dashboard (`src/local/dashboard.ts`), opened from a file in that folder. No tool may open it, link to it or return its key. No agent token opens any of these, and the approver recorded is always the constant `user`.
4. **Least privilege.** MCP and ingest tokens are separate scopes in separate Lambdas. The MCP Lambda never reads `raw/`. The ingest Lambda reads only `raw/apple-health-shortcuts/*`, and writes shared items to `raw/capture/*` without being able to read them back. Agents read the derived copy in `series/captures/`. The freshness Lambda reads `series/*` and the facts table (to count pending proposals), lists key names and publishes to the alert topic; it writes nothing. The review Lambda reads and writes `facts/*` and nothing else: no series, no raw, no notes, no alerts, no delete. Keep `test/stack.test.ts` asserting each grant.
5. **Health data stays out of logs.** Log counts and ids, never payloads. Per-sample health data is off in the cloud (`allowRawHealth: false`).

## How to change things

- **Bugs: write the failing test first.** Show that it fails, then fix the bug. `test/e2e.test.ts` drives the real handlers through the dev server with the official MCP client. Unit tests sit beside it.
- **Setting up a new store:** follow `.claude/skills/setup/SKILL.md`. Ask about the owner's phone, apps and data first, and don't assume the README's example setup.
- **New source:** follow `.claude/skills/add-source/SKILL.md`, whatever harness you run in. Store raw first, then add a versioned normaliser, a dry-run mode and a rebuild path, with tests for each.
- **Time:** times are stored as UTC epoch ms. Days and nights are computed in `PM_TIME_ZONE` (`Pacific/Auckland`). Use `parseBound`, `formatLocal` and `startOfLocalDay` in `src/core/time.ts`; never parse `YYYY-MM-DD` with `new Date()`.
- **Request size:** a direct POST must stay under 5 MB, because the Lambda event is capped at 6 MB and escaped JSON counts double. Bigger bodies need a presigned upload (`/ingest/shortcuts/upload`).
- **Infra:** everything is in `infra/stack.ts`, except the spending alert in `infra/budget-stack.ts` (its region comes from `budgetRegion`). Deploy both with `npm run deploy` (`cdk deploy --all`). Data resources (bucket, table, KMS key) are `RETAIN`. Keep them that way.
- **Website docs:** each article is `site-src/docs/<slug>.html`, a JSON metadata comment and then the body. Edit that, run `npm run build:docs`, and commit the source and the files it writes in `site/`; a test fails if they differ. Describe only what the code does, and when you change a feature, update its article and its `updated` date.
- **Decisions:** when you depart from the design or pick between real options, add a numbered entry to `docs/decisions.md`.

## Secrets and the live stack

- **Tokens.** Create them with `pm tokens new … --save`, which never prints them. Never print a token, and never put one in a file in the repo, a commit, a log or a chat. Tokens live in `~/.config/personal-memory/tokens.json` (mode 600). `deploy.config.json` holds only SHA-256 hashes and is git-ignored. Scripts read tokens from the file themselves.
- **Writes to the live stack are permanent**, because raw data can't be deleted. Use `?dryRun=1` on `/ingest/shortcuts`, and the metric `pm_deploy_check` for any test write, so it's labelled. `npm run live-check` is read-only; `--write` adds labelled records.
- **Deploy and AWS changes need the owner's go-ahead.** Run `aws sts get-caller-identity` first: deploy as the IAM user `admin`, never as root.
- **Transcripts.** The SessionEnd hook uploads every Claude Code session transcript to the store, including this one, so don't paste secrets into sessions.

## Where things are

```
src/core/     domain: types, fact state machine, fact service, search, sleep, auth, time, review session
src/storage/  BlobStore seam (folder | S3), raw store, fact log and index, Parquet series
src/ingest/   normalisers (Health Auto Export, Shortcuts), health pipeline, transcripts, notes
src/mcp/      MCP server and tools
src/http/     Request → Response apps for MCP, ingest and the owner review page; the look shared by the sign-in and review pages
src/aws/      S3 and DynamoDB adapters, Lambda entrypoints, S3 events
src/monitor/  freshness check (daily Lambda and `pm freshness`)
src/local/    dev server (emulates presigned PUTs and S3 events), stdio server, dashboard for a local folder
infra/        CDK stack, and the installer that ships in the ready-made template
docs/         decisions, guides, and the roadmap (roadmap.md)
site/         the public website: plain HTML, CSS and JavaScript, no build step
site-src/     the docs articles; `npm run build:docs` writes site/docs/, sitemap.xml, robots.txt and llms.txt
site-infra/   hosting for that website only; separate from the memory stacks
```

Never commit personal data: no real names, places, account ids, live URLs or records, including in test fixtures.
