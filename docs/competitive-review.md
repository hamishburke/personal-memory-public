# What would make someone switch memory servers?

21 December 2026 · Maintainer assessment for the 0.2.0 candidate

## Who should choose this?

Start with someone who uses two assistants, has already had one remember something incorrectly, and is willing to review durable facts. Their problem is having to correct the same assumption in several places.

> One shared memory. You approve the facts.
>
> An assistant turns “I work from home on Fridays” into “every weekday”. Fix the suggestion once. The next connected assistant that searches your store can find the corrected schedule.

Show the actual tool result. Never promise that a model will search, that its own saved memories change, or that approval covers notes, summaries and health records. A single client with useful built-in memory may be sufficient. Switching only pays off when the shared record or its history matters.

## The strongest reasons to choose another tool

| Alternative | What would win the customer | Our answer and its limit |
|---|---|---|
| [Reference MCP knowledge graph](https://github.com/modelcontextprotocol/servers/tree/main/src/memory) | Quick local setup, explicit relationships and immediate edits. No approval backlog. | Choose Personal Memory if you want to inspect a claim before another client relies on it. A graph is a better fit for modelling relationships with direct writes. |
| [Marinski memory-mcp](https://github.com/Marinski/memory-mcp) | The closest challenge. Session search, provenance, human review of distilled facts, staleness checks and a two-step hard delete. | Approval alone is a weak pitch. Its documented direct remember path and reviewed distillation are separate. Here an MCP client can only propose a fact. Choose the alternative if hard deletion matters. |
| [MCP Memory Service](https://github.com/doobidoo/mcp-memory-service) | Local ONNX embeddings, dashboard and automatic hooks. Keeping records local is already available elsewhere. | Our local server runs without a model download. The cost is weaker paraphrase recall and reliance on callers to actually search. |
| [Supermemory MCP](https://github.com/supermemoryai/supermemory/blob/main/apps/mcp/README.md) | Hosted access, spaces, profiles and search across documents and memories. Less infrastructure for multiple devices. | Our AWS option gives a single owner direct control of storage and the log. It also makes that owner responsible for access, costs and backups. Local stdio does not connect a remote app by itself. |
| [Mem0](https://github.com/mem0ai/mem0) | A developer adding memory to a product gets hybrid retrieval and a choice of storage and model providers. | This project is for a single person operating a store. Avoid pitching it as multi-tenant infrastructure. |

## A correction test, not a leaderboard

I ran two independent SDK clients against [reference server 2.2.4](https://www.npmjs.com/package/@modelcontextprotocol/server-memory/v/2.2.4) on Node 26.12.1. Two stdio processes shared a fresh temporary MEMORY_FILE_PATH. No model or personal records participated. The other alternatives above were assessed from their own documentation.

1. Client A called `create_entities` for a person named Traveller with one observation, “Prefers window seats.” Client B found it immediately with `search_nodes("window")`.
2. Client A called `add_observations` with “Prefers aisle seats.” Searching for “aisle” returned Traveller with both observations. A client can delete the earlier observation. Adding another observation alone does not express a correction.
3. In this checkout run `npm run demo:memory`. Two in-process MCP clients use independent connections and the same temporary log. Client B searches for “seats” before approval, after the scripted owner edits and approves, and after retraction. The command checks zero hits, one corrected hit under the same ID, then zero hits.

The difference is who makes the decision and when. These operations have different semantics. Neither result establishes superior retrieval. For a dated change to an already approved preference, see [recall semantics](recall.md). Correcting an error and changing a preference on a particular date are separate operations.

## Investment order after 0.2.0

1. **Offer a facts-only connection.** A writing assistant should be able to read approved writing preferences without gaining health, note or write tools. Enforce category and time filters on the server for a separately scoped credential. Test direct calls, archive flags, metadata counts, other categories and pending proposals. A prompt or startup filter is insufficient. Local software with filesystem access remains trusted.
2. **Measure paraphrases on unseen queries.** The [synthetic benchmark](../scripts/benchmark-memory.ts) matched 15 of 18 expected sets with sparse retrieval and all 18 with the AWS hybrid ranker. The [conversational test](../scripts/evaluate-retrieval.ts) still missed six answerable questions with both methods. Freeze a separate test set with dated corrections, confusing near matches and questions with no answer. Compare both methods on the same eligible facts. Reject any change exposing withheld records. Report false positives, recall, disk cost and cold-start latency.
3. **Make corrections discoverable after approval.** Show the previous wording, evidence and effective dates together, with a choice between correcting a mistake and recording a change from a date. Demonstrate that a second client gets the correct answer for yesterday and today. Keep retraction distinct from erasure.

## How to judge the launch

Compare the 28 days before and after deployment in Search Console for the comparison and local setup URLs separately. Track impressions, clicks and query language around shared memory and owner review. Compare existing aggregate setup and GitHub actions per 100 page requests, with crawler traffic separated. These are action counts, not unique people or installations. Check a fixed set of questions about correcting shared AI memory in fresh assistant sessions each week. Record linked sources and whether the answer explains the retention limit. A crawler request or a referrer does not establish a citation. Never collect the wording of a visitor’s correction.
