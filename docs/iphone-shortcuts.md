# Apple Health → personal memory with a free Shortcuts automation

No subscription needed. A Shortcut reads Health samples and posts them to `/ingest/shortcuts`, and a daily automation runs it.

**What's tested and what isn't.** The endpoint is tested and live. It accepts several body shapes, numbers sent as text ("1,234"), and sleep stages. I couldn't run Shortcuts on an iPhone, so the steps below aren't tested. Use **dry run** to check each step: with `?dryRun=1` the server stores nothing and replies with what it understood.

## What you need

- URL: `<ApiUrl>/ingest/shortcuts`. `<ApiUrl>` is the stack's `ApiUrl` output: run `aws cloudformation describe-stacks --stack-name PersonalMemory --region ap-southeast-6 --query "Stacks[0].Outputs"`, or look at the end of `npm run deploy`.
- Token: the `ingest:iphone` value in `~/.config/personal-memory/tokens.json` on your Mac. Copy it to the phone through your password manager or Universal Clipboard.

## 1. Build the Shortcut, starting with one metric

Shortcuts app → **+** → name it **Push health**. Add these actions in order:

1. **Find Health Samples**
   - Type: **Steps**
   - Add filter: **Start Date** · **is in the last** · **7 days**. The overlap with earlier runs is on purpose: the server de-duplicates, and a Watch that was away from the phone for a few days still gets its samples in. Hourly steps for a week are a few kilobytes.
   - Sort by **Start Date**, **Oldest First**. No limit.
   - If it offers **Group By**, choose **Hour**. That's far fewer samples and a much faster run.
2. **Repeat with Each** item in *Health Samples*. Inside the loop:
   1. **Format Date**. Input: *Repeat Item* → tap it → **Start Date**. Date Format **ISO 8601**, **Include Time** on. Rename the output `Start`.
   2. **Format Date** again with *Repeat Item* → **End Date**. Rename it `End`.
   3. **Dictionary** with four Text keys:
      - `value` → *Repeat Item* → tap the token → **Value**. A bare *Repeat Item* sends the whole sample, not its number.
      - `start` → `Start`
      - `end` → `End`
      - `source` → *Repeat Item* → tap → **Source**
   4. **Add to Variable**: *Dictionary* to a variable named `samples`.
3. *(End Repeat.)*
4. **Get Contents of URL**
   - URL: the URL above followed by `?dryRun=1` for now
   - Method **POST**
   - Headers: `Authorization` = `Bearer <your token>`. Spell the key with a **z**; iOS autocorrect may change it to "Authorisation", and then every request gets 401. The token starts with `pm_ingest_`; the hex value in `deploy.config.json` is only its hash.
   - Request Body **JSON**, with three fields:
     - `metric` (Text) = `Steps`
     - `unit` (Text) = `count`
     - `samples` = the `samples` variable. Pick the variable itself, not text containing it.
     - `group` (Text) = `hour`, if Find Health Samples uses **Group by Hour** (`day` for Group by Day; leave the field out otherwise). Each sample then counts as that hour's total, so a step that syncs late updates the hour instead of being counted twice.
5. **Quick Look** on *Contents of URL*.

Run it. You should see something like:

```json
{"dryRun":true,"metrics":24,"skipped":0,"preview":[{"metric":"step_count","units":"count","at":"2026-12-16T20:00:00.000Z","qty":412,"source":"Alex's iPhone"}]}
```

Check `metrics`, `skipped` and `preview`:

- **`metrics` is 0 and `skipped` > 0:** read `skippedExamples`. "start is not ISO 8601 with an offset" means a Format Date step isn't set to ISO 8601. "sample is not a JSON object" means `samples` went in as plain text.
- **`preview.at` is a few hours off:** that's fine. It's shown in UTC; NZ is 12–13 hours ahead.
- **`qty` is null:** the `value` key isn't getting *Value* from the Repeat Item.

When it looks right, remove `?dryRun=1` from the URL and run it once more. The reply now has a `rawKey`, meaning the data is stored.

## 2. More metrics

For each extra metric, duplicate actions 1–4 (select them, then Duplicate), clear `samples` first with **Set Variable** `samples` to nothing, and change the Type and the `metric` and `unit` fields.

**Watch out when duplicating.** Copied actions keep pointing at the *original* block's variables. In the copy, re-pick every token: the two Format Date inputs (this loop's *Repeat Item* → Start Date / End Date), the Dictionary's `value`, `start`, `end` and `source`, and the `samples` field. If you skip this, every sample gets the first block's dates. For sleep, also set **Group by** to **None** and turn **Fill Missing** off: those apply to quantities like steps, not to sleep stages. Good low-volume ones to start with:

| Health type | `metric` | `unit` |
|---|---|---|
| Resting Heart Rate | `Resting Heart Rate` | `count/min` |
| Heart Rate Variability | `Heart Rate Variability` | `ms` |
| Weight | `Weight` | `kg` |
| Body Fat Percentage | `Body Fat Percentage` | `%` |
| Active Energy (Group By Hour) | `Active Energy` | `kcal` |
| Sleep | `Sleep` | `hr` |
| VO2 Max | `VO2 Max` | `mL/kg/min` |

The server maps these names to the same metric names Health Auto Export uses (`resting_heart_rate`, `weight_body_mass`, …), so `query_health` works the same either way. For sleep, each stage (Core, Deep, REM, Awake) arrives as a sample, and the server records its duration in hours. `query_health` then returns one entry per night, labelled with the date you woke up.

Skip raw **Heart Rate** unless Group By is available. An Apple Watch records thousands of samples a day, and a Repeat loop over that many is slow.

## 3. Run it every day

Shortcuts → **Automation** → **+** → **Time of Day** → choose a time → **Daily** → **Run Immediately** → **Next** → action **Run Shortcut** → *Push health*.

Pick a time when the phone is usually unlocked or recently used, say 7:30 am. iOS protects Health data while the phone is locked, so a run at 3 am may fail. I haven't confirmed how Shortcuts behaves there. If runs fail, try a trigger you cause yourself, such as **Alarm** → *is Stopped* (your wake-up alarm) or **Charger** → *is Disconnected*.

## Backfill

To load history, change the filter to **in the last 30 days**, run it by hand, then change it back.

A direct POST can carry about 5 MB; anything bigger gets a 413 that says so. Hourly steps for 30 days are far below that, but raw heart rate or a long history isn't. For big bodies, use the upload route instead, which takes up to 32 MB:

1. **Get Contents of URL**: POST to `<ApiUrl>/ingest/shortcuts/upload?unit=count&group=hour` with the `Authorization` header and no body. Put `metric` in the query string too if the body won't have one.
2. **Get Dictionary Value** `upload` from the result, then `url` from that.
3. **Get Contents of URL**: that `url`, method **PUT**, header `If-None-Match` = `*`, and the same JSON body as a normal push (`metric`, `unit`, `group`, `samples`).

The server processes it a few seconds after it lands. There's no reply with a preview, so check it afterwards with `query_health`, and try the shape with `?dryRun=1` on the normal route first. These steps aren't tested on an iPhone; the route itself is tested and live.

For years of history, the Health app's full export (`export.xml`) is the better route. There's no importer for that yet.

## Save something from the share sheet

A second, separate Shortcut sends a note, link or page to `/ingest/capture`, where your connected apps can find it with `search_captures`. Like the steps above, these aren't tested on an iPhone; the route is.

1. New Shortcut, named **Save to memory**. Open its details (ⓘ) and turn on **Show in Share Sheet**. Accept only **URLs**, **Text** and **Safari web pages**.
2. **Get Contents of URL**
   - URL: the `CaptureUrl` output followed by `?dryRun=1` for now
   - Method **POST**, header `Authorization` = `Bearer <your ingest token>`
   - Request Body **JSON**, with `text` (Text) = *Shortcut Input*. A link on its own is recognised as a link.
3. **Quick Look** on *Contents of URL*.

Share a page to it. The reply shows the `url` and how many `characters` of text it understood. Then remove `?dryRun=1`, and swap Quick Look for **Show Notification** if you like.

To keep the words of an article and not just its link, add **Get Contents of Web Page** before step 2. Send its result as `text`, and *Shortcut Input* as `url`. You can also send `title` and `source`. The limit is 1 MB. Pictures and files aren't supported.

**What you share is kept for good, and every app you've connected can read it.** Don't share passwords or anything you may need to delete.

## How the server reads the body

- `{ "metric", "unit", "samples": [ { "value", "start", "end", "source" } ] }` (the shape above)
- `{ "metrics": [ <that>, … ] }`, or a list of them
- a list of samples, or newline-delimited samples, with `?metric=Steps&unit=count` in the URL
- `samples` as a single dictionary, or as text with one JSON sample per line

Dates must be ISO 8601 with an offset. Values can be numbers or numeric text ("1,234", "72 count/min"). Ambiguous decimal commas ("0,5") are refused rather than guessed. Every push is stored raw first, so a better normaliser can reinterpret it later (`pm series rebuild`).
