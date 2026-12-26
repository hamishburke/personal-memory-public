# personal-memory dashboard

A local control panel for the personal-memory stack: Lambda health, the S3 bucket
and its newest uploads, your facts with an entity graph, source freshness, and a
read-only Athena console over the health series.

It runs on your machine, binds to `127.0.0.1`, and uses the same
AWS credentials you already `aws login` with. It creates no AWS resources.

## Run

```bash
npm run dashboard          # http://127.0.0.1:8791
```

Needs a fresh AWS session (`aws login`) like every other `--aws` command. If you keep encrypted snapshots as releases in a private GitHub repository, set `backupRepo` in `deploy.config.json` and use `gh auth status` to check access. That repository and its workflow are yours to set up and aren't included here. The dashboard reads GitHub release metadata, workflow state and the backup enable flag, not the encrypted archive. An enabled schedule plus a release no older than eight days means “On schedule”. It is not a restore test. Without GitHub access the AWS views still work.

Bookmark a tab using its hash. Older addresses such as `#storage` and `#query` still open the page that now holds them. Filters and drafts stay in memory, not in the URL or browser storage. Refresh checks live sources, GitHub and AWS; returning to a hidden tab after 15 minutes refreshes it unless a fact is open. Stale facts require a refresh before writes. [Recovery and standalone instructions](../docs/return.md).

## What each tab does

| Tab | What it shows |
|---|---|
| **Home** | The top block lists everything that needs you: facts to review, sources that stopped, a late backup, errors. Under that, every approved fact is a dot, stacked by topic and coloured by who suggested it: point at one to read it, click to open it. Below the block: what feeds your memory (data sources, which only send, and AI apps, which read and suggest), and what you approved most recently. Every row opens what's behind it. An empty store shows the first steps instead. |
| **Facts** | All facts, by state, category, who suggested them, or text. Approve, edit or reject one that's waiting, or remove an approved one. The graph arranges facts by category in rows, with links between a fact and the one it replaced. |
| **Connections** | The address for your apps, the prompts that go with it, each source's age and limit, and the labels of your keys. |
| **Health** | Two weeks of steps and sleep, from the same de-duplicated records apps read, plus workouts. A day with no reading says so instead of showing zero. |
| **Health → Ask something else** | A Logs-Insights-style console for Athena: a visual **Builder** (dataset, aggregate, measure, group by, filter, order, limit, time range) that writes the SQL for you, a **SQL** mode for raw queries, and results as a table or an interactive chart (bar, line, area, pie, scatter: hover for values, click to pin). **Copy CSV** copies the current result set. Only `SELECT` / `WITH` / `SHOW` / `DESCRIBE` are allowed. |
| **System → Functions** | Each `PersonalMemory` function: state, runtime, memory, and runs / errors / average duration over the last 24h (CloudWatch). Also the stack's addresses. |
| **System → Security** | Dependabot alerts (open count, severity, package, fixed-in version, and a link to the fixing PR where one exists) plus a local `npm audit`. Local audits need the source checkout. |
| **System → Stored files** | Objects, bytes and an **estimated monthly storage cost** per top-level prefix (`raw/`, `facts/`, `series/`), plus the 30 newest objects. Cost uses the S3 Standard list price for ap-southeast-6 ($0.0262/GB-month); listing is capped at 50k keys. |

It looks like the website and the sign-in page on purpose. Pink always means something needs you. The words for a fact's state come from `src/core/words.ts`.

### Query

- **Load query builder** explicitly starts schema discovery. Pick a dataset (`health_metrics` or `health_workouts`),
  an aggregate (`sum`/`avg`/`min`/`max`/`count`), a measure, a group-by, an optional
  metric/workout and source filter, and a time range. The generated SQL is shown live
  underneath; press **Run query**.
- **SQL** mode flips to a free-text editor, pre-filled with whatever the builder would
  have produced.
- Results render as **Table**, or as a chart. Chart type auto-picks (line for dates, bar
  otherwise) until you choose one yourself; the choice then sticks. Hover a mark for its
  value, click to pin it. The time-range control applies to Builder queries only — in SQL
  mode write the `WHERE day >= …` yourself.
- The typeahead lists (metrics, sources, workouts) come from `/api/schema`, which runs two
  small Athena queries and caches the result for 10 minutes. Synthetic `pm_*` metrics
  (e.g. `pm_deploy_check`, written by `live-check --write`) are hidden from the builder so
  test data does not pollute the pickers.

### Security

- **Dependabot alerts** come from the GitHub API (`gh api …/dependabot/alerts`); each row
  links to the open Dependabot PR that fixes it when one exists, otherwise to the alert.
- **npm audit** runs locally and lists anything the GitHub advisory DB flags.
- Both sources are cached for 2 minutes.
- Dependabot alerts must be **enabled** on the repo (Settings → Code security). If they are
  off the tab says so. Set `githubRepo` in `deploy.config.json` to your private copy of this repo.

## How it touches the stack

- **Reads** go straight to the AWS SDK (CloudFormation, Lambda, CloudWatch, S3,
  Athena) and to the owner CLI (`pm facts list --aws`).
- **Writes** (approve / edit and approve / reject / retract) shell out to `npm run pm -- …`
  so every state change goes through the same state machine, event log and
  provenance the rest of the system uses. The dashboard never writes DynamoDB or S3
  itself.
- **Athena** runs in the `personal-memory` workgroup, which caps each query at 1 GB
  scanned (about half a US cent) and writes results to its own bucket.

## Config

All optional; defaults match the deployed stack.

| Env | Default | Meaning |
|---|---|---|
| `PM_DASHBOARD_HOST` | `127.0.0.1` | Bind address. |
| `PM_DASHBOARD_PORT` | `8791` | Port. |
| `PM_DASHBOARD_TOKEN` | *(unset)* | If set, every `/api/*` call needs `Authorization: Bearer <token>` (or a `pm_dash=<token>` cookie). |
| `PM_REGION` | `region` in `deploy.config.json` | AWS region. |
| `PM_STACK` | `stackName` in `deploy.config.json` | CloudFormation stack name. |
| `PM_WORKGROUP` | `personal-memory` | Athena workgroup. |
| `PM_GLUE_DB` | `personal_memory` | Glue database. |

## Deploying it later

The auth hook and env config are already there: set `PM_DASHBOARD_TOKEN` and a
non-loopback `PM_DASHBOARD_HOST` and it refuses every request without the token.
For a real remote deployment you would still want TLS and a proper identity in
front of it — it holds admin credentials, so treat it like an admin console, not a
public app.

## Limits

- The bucket listing is capped at 50k keys; per-prefix numbers are exact only below
  that.
- Lambda metrics use one 24-hour datapoint per function, not a time series.
- The graph links only explicit supersedes; it does not infer relationships.