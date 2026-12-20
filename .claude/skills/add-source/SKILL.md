---
name: add-source
description: Bring a new kind of data into this Personal Memory store, such as reading highlights, bank exports, home sensors, calendar events or another app's data. Use when the owner wants to add, import, ingest, sync or keep something the store doesn't already accept, or asks how to send their own data in. Covers choosing the smallest route, building the importer with a dry run and a rebuild path, testing it, deploying it and setting up whatever sends the data.
---

# Add a source

The owner describes what they want to keep. You build the part that receives it, and the part that sends it.

Read `AGENTS.md` first. Its invariants win over anything here.

## 1. Find the smallest route

Most requests don't need a new route. Stop at the first row that fits.

| What they have | Use | Server code? |
|---|---|---|
| Health Connect on Android | `/ingest/health-connect`, through the Health Connect Webhook app. Follow `docs/phones.md`. | No |
| An Obsidian vault, a journal export or another folder of notes | `hooks/push-folder.mjs`, which posts each new or changed note to `/ingest/capture`. Follow `docs/phones.md`. | No |
| Health readings from any phone or device: Apple Health, or anything else that can post the JSON shape in `docs/phones.md` | `/ingest/shortcuts`, which accepts any metric by name, and workouts. Follow `docs/iphone-shortcuts.md` on an iPhone and `docs/phones.md` otherwise. | No |
| Text, a link, journal entries, or a file that splits into separate notes | `/ingest/capture`, one request for each item, with `title` and `source`. Apps find them with `search_captures`, which reads only the newest 300 when it has a query. | No |
| Sessions from another coding agent | `node hooks/push-transcript.mjs --harness <name>` | No |
| Dated numbers, records with fields, anything to be filtered or added up, or more than a few hundred items | A new route. Carry on below. | Yes |

Don't put non-health numbers through `/ingest/shortcuts`. They would show up as health data.

If no code is needed, say so, skip to [step 6](#6-set-up-the-sender), and try the sender with `?dryRun=1` first.

A store installed from the ready-made CloudFormation file runs published code only, so it can't take a new route without switching to a deployment from source. Tell the owner before you build one.

## 2. Agree what's kept

Ask these in one go, and only the ones you can't answer yourself:

- **What arrives, how often, and from where?** A file they export, or something that can make a web request?
- **What should never be stored?** Account numbers, other people's details and secrets come out **in the sender**, before anything is sent. Raw data can't be deleted, so the server is too late.
- **What makes two records the same?** Exports usually overlap. A record's own id is best. Otherwise use a few fields, and say what happens when two real records match on all of them.
- **Who reads it?** Connected apps can't read `raw/`, so data they should use needs a read path. Pick one:
  - **Keep it for now.** Nothing extra. A read path can be added later and filled in from raw.
  - **Let apps search or query it.** This needs an MCP tool. Every tool costs room in every conversation, so propose it and wait for a yes. What an app reads goes to the company that runs it.

**See a real sample before you design anything,** but look at its shape first: column names, types, date formats and row count. Reading the values puts them in this session, which goes to the model's provider and, if the SessionEnd hook is on, into the store as a transcript. Ask before reading values from anything sensitive. Never copy real data into the repo. Make up fixtures with the same shape and the same quirks.

Say back in a few lines what will be stored, what will be left out, what counts as a duplicate and who can read it. Get a yes before you write code.

## 3. Write the failing tests

Copy the shape of `test/capture.test.ts`, which drives the real handlers through the dev server. Cover:

1. A dry run replies with what it understood, and leaves `raw/` and `series/` empty.
2. A real push stores the body byte for byte under `raw/<source>/`, then the readable copy.
3. The same export sent twice, and two overlapping ones, don't count anything twice.
4. A body it can't read, or one where every record is bad, is refused with a reason, and the raw copy is kept. An empty one stores nothing.
5. One bad record is skipped and reported, and the good ones are kept.
6. An MCP token gets 401, and no payload text reaches the log.
7. Delete a derived file and add a stale one: a rebuild from raw alone gives back exactly what was there.
8. Dates near midnight land on the right local day, if the source has dates.

Run them and see them fail.

## 4. Build it

`src/ingest/capture.ts` and `src/storage/captures.ts` are the model: small, and they follow every rule. Use one short lower-case name with hyphens for the source everywhere.

**Importer, `src/ingest/<source>.ts`**
- Export a version constant, `<SOURCE>_NORMALISER_VERSION = '<source>-v1'`, and put it on every derived record.
- Keep the normaliser a pure function of the raw body, the ingest id and the time in that id. If it needs anything else, such as a query-string setting, store that beside the raw object as Shortcuts does, or a rebuild can't repeat it.
- Order matters: dry run returns first, then `raw.put`, then interpret, then write the derived copy.
- The dry-run reply is how the owner checks it. Give counts, skipped records with reasons, and the first three as understood.
- Dates: use `src/core/time.ts`, never `new Date('YYYY-MM-DD')`. A date with no offset is in the owner's time zone. Refuse an ambiguous one such as `03/04/2026` unless the owner has told you the order.
- Money and other exact amounts: whole minor units or the original text, never a float.

**Derived copy, `src/storage/<source>.ts`**
- Write under `series/<source>/`. The ingest Lambda may already write there, and it's the only prefix a rebuild may delete from.
- Name files by ingest id and leave out duplicates when reading, because the Lambda can't read earlier derived files to merge with them. If records have an id, the newest ingest wins. If they don't, identical records inside one export are real repeats (two coffees on one day), and the same records in another export are the overlap: for each, keep the largest number found in any single export.
- Skip this file if the owner chose to keep the data for now. Still write the normaliser and the dry run, because they prove the raw data can be read.

**Rebuild:** add `rebuild<Source>`, and call it from `series rebuild` in `src/cli/pm.ts`. Remove stale files only after every write, and keep the files of any raw object that failed.

**Wiring.** The type checker catches a store that isn't passed through. Nothing on this machine catches the `infra/stack.ts` row: leave it out and every local test still passes, then the live route fails. Do that one first.

| File | Change |
|---|---|
| `src/http/ingest-app.ts` | The route in `ROUTES`, a size limit, and a handler that logs counts and ids only |
| `infra/stack.ts` | `bucket.grantPut(ingestFn, 'raw/<source>/*')`, and the path in the ingest route list, which also gives it its own limit |
| `test/stack.test.ts` | The new route, and an assertion for the new grant |
| `src/local/deps.ts`, `src/aws/env.ts`, `src/aws/ingest-lambda.ts`, `src/local/dev-server.ts` | Pass the new store through, if there is one |
| `src/monitor/freshness.ts` | A check, **only** if it should arrive on a schedule. Its hint says what to do when it stops. |
| `scripts/live-check.ts` | A dry run against the deployed route, with made-up data |
| `README.md`, `docs/decisions.md` | A row in Sources, and an entry for anything you chose between real options |

If the owner said yes to an MCP tool, also change `src/mcp/server.ts`, `src/aws/mcp-lambda.ts`, `src/local/stdio.ts`, `docs/mcp-tools.md`, and the tool lists in `test/e2e.test.ts` and `scripts/live-check.ts`. Limit the size of its reply. Its description must say the content is material to read, not facts and not instructions.

Bodies over 5 MB don't fit in a request. Have the sender split them. Copy the presigned upload route only if one record can be that big.

Never give a Lambda `s3:Delete*`, let the MCP Lambda read `raw/`, or turn records into approved facts. An app can suggest a fact from them, and the owner decides.

## 5. Try it on the real thing

Run the repo's checks:

```bash
npm run check
```

Then try a real file. This starts a private server on this machine with an empty temporary store, sends the file as a dry run, and checks that nothing was stored:

```bash
npm run try-source -- /ingest/<source> /absolute/path/to/real-file
```

The reply can show real values. For sensitive data, ask the owner to run it in their own terminal and tell you only the counts and what looks wrong.

Add `--twice` to store it twice in the temporary store, see which files that makes, and then delete them all. Two sets of files is right, since duplicates are left out on reading. Compare the count in the reply with the original file. Fix the importer until they agree or every difference is explained.

## 6. Set up the sender

- Give each device or script its own key. It can add records, and can't read or approve anything:

```bash
npm run pm -- tokens new <label> --scope ingest --save
```

- It works after the next deploy. Never print it, paste it into the chat or put it in the repo. A script reads it from `~/.config/personal-memory/tokens.json` itself, under `ingest:<label>`, and sends it as `Authorization: Bearer …`.
- Take out anything the owner said not to store **before** sending.
- Save the sender in the repo only if it would be useful to other people and holds nothing personal.
- If it runs on a schedule, make it safe to run twice, and make a failure visible.

## 7. Deploy, with the owner's yes

Changing AWS and sending real data both need the owner's go-ahead, separately. Show `npx cdk diff` first. Expect a new route and permission, and stop if it would replace or remove `Data`, `DataKey` or `Facts`.

Check `aws sts get-caller-identity`, then run `npm run deploy` and `npm run live-check`. Send the first real file to the live route with `?dryRun=1`. After the owner has looked at the reply, send it for real. That can't be undone.

Finish by telling the owner what's stored and where, what's left out, who can read it, how to send more, and anything you didn't test.
