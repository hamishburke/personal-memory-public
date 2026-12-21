# Roadmap

What's left, in order. The order matters: no new automatic sources until losing the AWS account wouldn't mean losing the data.

## Being able to rely on it

Built: the daily freshness check and alarms, the spending alert, CI, the transcript folder filter, token rotation, separate limits for each ingest route, the normaliser version on every derived row, and the [runbook](runbook.md).

Left:

- **Turn on the second copy and restore from it once.** The code and [steps](runbook.md#second-copy-in-another-account) are there. It needs a second AWS account.
- **Object Lock on the store itself.** Worth doing once the second copy works. It can't be turned off again.
- **Years of Apple Health history.** The Health app's `export.xml` has every sample from every device, so the Watch and iPhone both count the same steps. The daily Shortcut sends hourly totals that Health has already merged. Importing one over the other would double count or overwrite good data, so first decide how devices are merged and which source wins for a day that has both. Until then, the Shortcut's [backfill](iphone-shortcuts.md#backfill) goes back as far as you ask it to.

## Quick capture

Built: `/ingest/capture`, `search_captures`, and [the Shortcut guide](iphone-shortcuts.md#save-something-from-the-share-sheet).

Left: deploy it, build the Shortcut on a phone, and share one page from Safari. Pictures aren't supported.

## More sources

After the second copy works. Each follows [the same steps](runbook.md#add-a-source).

| Source | What it adds |
|---|---|
| More Apple Health metrics | Resting heart rate, HRV, weight, VO2 max. The server already accepts them; they need adding to the Shortcut. |
| Hevy | Sets, reps and weights, which Apple Health doesn't keep |
| Calendar | Where time went. Summaries only |
| GitHub | What was built, and when |
| Other coding agents | Their transcripts, through `push-transcript.mjs --harness` |
| Mail | Commitments and contacts. Never full messages by default |
| Money | Spending patterns. Last, because it needs the strictest privacy rules |

## Making the memory smarter

- **Suggest facts from notes, transcripts and captures.** A scheduled job asks a model for candidates and files them as proposals. You still approve each one. It would send private text to a model on a schedule, so choosing the model, the cost limit and what it may read comes first.
- **Evaluate hybrid search on unseen questions.** AWS now combines sparse and dense retrieval. Expand the [recall tests](recall.md) with new paraphrases, near misses and unanswered questions. Measure latency as the store grows.
- **Limit `list_proposals`.** See [the tools review](mcp-tools.md).

## Other plans

- [Hosted plan and community fund](hosted-plan.md): a proposal, waiting on three decisions: the measured cost per person, the fee, and how donations are held.
- [Install file](install-file.md): built, with no release published yet and no test on a real account.
