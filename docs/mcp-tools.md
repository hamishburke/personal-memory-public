# The MCP tools, and whether each earns its place

Every tool's name and description is sent to the model in each conversation, used or not, so a tool has to be worth that. Removing or renaming one breaks every connected app, so any change here needs an entry in [decisions.md](decisions.md).

| Tool | For | Size of a reply | Verdict |
|---|---|---|---|
| `get_context` | Starting a task that depends on you | Up to 8 facts, or 50 if asked. Only `full: true` is unbounded | Keep |
| `search_memory` | One specific detail | 10 facts by default, 50 at most | Keep |
| `propose_fact` | Suggesting something worth remembering | One record | Keep |
| `list_proposals` | Checking what's waiting during a review or import | **Every pending proposal, with no limit** | Keep, but add a limit |
| `list_health_metrics` | Finding a metric's exact name | One line per metric | Keep |
| `query_health` | One metric over a date range | One line per day, 400 days at most | Keep |
| `query_workouts` | Training sessions over a date range | One record per workout | Keep |
| `search_captures` | Something you shared from your phone | 10 excerpts of 400 characters, or one item up to 20,000 | New |
| `log_session_summary` | Keeping a note when you ask for one | One key | Keep only if notes get read |

`query_health` and `query_workouts` cover up to 400 inclusive dates in the store’s time zone. Nightly sleep counts wake dates, with each night starting at 18:00 the previous day. Either bound can be a timestamp with an offset. It filters start times exactly, and a partial day or night counts towards the limit.

The Google-authenticated connector adds `review_backlog` and `prepare_review_batch`. See [web access](web-access.md#reviewing-pending-memory-with-claude-or-chatgpt).

## Answers to the open questions

- **Does `get_context` return too much?** Not any more. It used to return every active fact. It now takes an objective and returns a short list.
- **Could the three health tools be one?** They could, but the split is doing a job. Metric names aren't guessable, and a wrong name returns nothing, which reads as "no data". Looking the name up first avoids that.
- **Is anything missing?** Two gaps were raised. Saying "this is wrong now" is covered by `propose_fact` with `supersedes` or `disputes`. Fetching one fact by id isn't covered, and nothing has needed it yet.
- **Is `log_session_summary` worth keeping?** It writes notes that no tool reads. It earns its place once something turns notes into proposals ([roadmap](roadmap.md#making-the-memory-smarter)). If that's dropped, drop this too.

Nothing has been removed. The sizes come from the limits in the code, not from measured conversations.
