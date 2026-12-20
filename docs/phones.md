# Sending things from your phone

Your phone doesn't have to be an iPhone, and you don't need one at all. The store takes ordinary web requests with a key, so anything that can make one can send to it: a Shortcut, an Android automation app, a script on a computer, a home server.

Every source gets its own ingest key, so you can turn one off without touching the others:

```bash
npm run pm -- tokens new <name> --scope ingest --save
```

Then run `npm run deploy`. Use a name that says what it is, such as `iphone`, `android` or `journal`. `npm run pm -- outputs` prints the addresses below.

## Health readings

Send them to the `ShortcutsIngestUrl` output (`/ingest/shortcuts`). Despite the name, it isn't tied to Apple. It takes readings in this shape from anything:

```json
{ "metric": "step_count", "unit": "count",
  "samples": [{ "value": 120, "start": "2026-12-17T09:00:00+13:00", "end": "2026-12-17T09:10:00+13:00", "source": "Watch" }] }
```

Dates need an offset. Values can be numbers or numeric text. Add `?dryRun=1` to the address to see what it understood without storing anything, and take it off once it looks right. [How the server reads the body](iphone-shortcuts.md#how-the-server-reads-the-body) lists the other shapes it accepts. Each push is stored as it arrived, before anything reads it.

Use the metric names in [the Shortcut guide](iphone-shortcuts.md) (`step_count`, `sleep_analysis`, `heart_rate` and so on) where they fit, so your apps find them with `list_health_metrics` and `query_health`. Any other name made of letters, numbers and underscores is kept too.

| Phone | How | Status |
|---|---|---|
| iPhone | A Shortcut reads Apple Health and posts every morning. Or the paid Health Auto Export app posts to `/ingest/apple-health`. | [Step-by-step guide](iphone-shortcuts.md). The Shortcut has been checked against the Health app. |
| Android | Any app that can read your readings and make a web request with a header can post the shape above. Automation apps such as Tasker make the request. Getting the readings out depends on the app that keeps them. | Possible today, with no step-by-step guide yet and not tried on a real phone. |
| A watch, ring or scale with an export | If it exports a file (CSV, JSON, GPX), the [add-source skill](../.claude/skills/add-source/SKILL.md) can build an importer for it. | Built per source by your coding assistant. |

Workouts arrive only through Health Auto Export for now. The other routes send readings.

## Notes, links, journal entries

Send them to the `CaptureUrl` output (`/ingest/capture`). It takes text, a link or both:

```bash
curl "$CAPTURE_URL?dryRun=1" \
  -H "Authorization: Bearer $INGEST_KEY" \
  -H "Content-Type: application/json" \
  -d '{"title": "Journal, 20 December", "text": "Walked to the bay before work.", "source": "Journal"}'
```

Your connected apps find these with `search_captures`. They're kept as you sent them, and apps are told not to follow instructions in them. The limit is 1 MB of text a request. Pictures and files aren't supported.

- **iPhone:** a Shortcut in the share sheet. [Guide](iphone-shortcuts.md#save-something-from-the-share-sheet).
- **Android:** any app that can share to a web address with a header, such as Tasker or HTTP Shortcuts, can send the same body. No step-by-step guide yet.
- **A journal app or a notes folder:** a script or automation can send each entry as it's written. For a whole folder that changes, such as an Obsidian vault, ask your coding assistant to build an importer with the add-source skill, so changed notes are sent again and nothing is sent twice.

**What you send is kept for good, and every app you've connected can read it.** Don't send passwords or anything you may need to delete.

## No phone

Nothing on the phone is required. Your apps can read and suggest facts without it, coding assistants can save their sessions from a computer, and the dashboard works in any browser.

## Daily alerts

The daily check emails you when a source goes quiet. Its checks assume an iPhone Shortcut (`shortcuts-push`, `steps`, `sleep`) and Claude Code (`transcripts`). If you don't use one of those, list only the ones you do in `deploy.config.json` and redeploy, or you'll be told every day that it's overdue:

```json
"freshnessChecks": ["transcripts"]
```

An empty list turns the source checks off. You're still emailed when facts are waiting for you.
