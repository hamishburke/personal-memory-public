# Phones, health data and notes

Everything here sends ordinary web requests with a key, so each sender gets its own ingest key. You can turn one off without touching the others:

```bash
npm run pm -- tokens new <name> --scope ingest --save
```

Then run `npm run deploy`. Use a name that says what it is, such as `iphone`, `android` or `obsidian`. `npm run pm -- outputs` prints the addresses below. Every sender can add `?dryRun=1` to its address to see what the store understood without storing anything.

## iPhone

- **Health:** a Shortcut reads Apple Health and posts to `ShortcutsIngestUrl` every morning. [Step-by-step guide](iphone-shortcuts.md). Health Auto Export, a paid app, posts to `HealthIngestUrl` instead ([README](../README.md#health-auto-export)).
- **Notes and links:** a second Shortcut in the share sheet posts to `CaptureUrl`. [Guide](iphone-shortcuts.md#save-something-from-the-share-sheet).

## Android

### Health Connect

[Health Connect Webhook](https://github.com/mcnaveen/health-connect-webhook) is a free, open-source app that reads Health Connect and posts it to a web address. Health Connect gathers data from Samsung Health, Fitbit, Google Fit and many other Android health apps, so this one route covers them.

1. Make an ingest key called `android`, and deploy.
2. Install Health Connect Webhook and give it access to the types you want.
3. Add a webhook with the `HealthConnectUrl` output as the address, followed by `?dryRun=1` for now.
4. Add a header `Authorization` with the value `Bearer ` and your key.
5. Choose JSON, and sync once by hand. The reply says how many readings and workouts the store understood, and what it skipped.
6. Remove `?dryRun=1`, and turn on background sync.

What it reads:

| Health Connect | Kept as |
|---|---|
| Steps, distance, active and total calories | `step_count`, `distance` (km), `active_energy`, `total_energy` |
| Heart rate, resting heart rate, HRV | `heart_rate`, `resting_heart_rate`, `heart_rate_variability` |
| Sleep, with stages | `sleep_analysis`, read into nights like Apple Health's |
| Exercise | Workouts |
| Weight, body fat, lean and bone mass, height | `weight_body_mass`, `body_fat_percentage`, `lean_body_mass`, `bone_mass`, `height` |
| Blood pressure, glucose, oxygen, temperature, breathing | `blood_pressure_systolic` and `_diastolic`, `blood_glucose`, `blood_oxygen_saturation`, `body_temperature`, `respiratory_rate` |
| Hydration, BMR, VO2 max, mindfulness | `dietary_water`, `basal_metabolic_rate`, `vo2_max`, `mindful_minutes` |

Cycle tracking, sexual activity and nutrition are stored as they arrived, but never turned into anything an app can read. Mindfulness session titles and notes are kept the same way. Every push is kept raw first, so a later version can read more (`pm series rebuild`).

To be told if it stops, add `"health-connect-push"` to `freshnessChecks` in `deploy.config.json`.

### Notes and links

Any Android app that can share to a web address with a header can post to `CaptureUrl`. HTTP Shortcuts (free, open source) shows up in the share menu: make a shortcut that posts JSON with `text` set to the shared text, and the header `Authorization: Bearer <key>`. Tasker can do the same.

## Workouts from anywhere

Anything that can make a web request can post workouts to `ShortcutsIngestUrl`, alone or beside readings:

```json
{ "workouts": [{ "name": "Run", "start": "2026-12-17T17:00:00+13:00", "end": "2026-12-17T17:45:00+13:00",
                 "distance_km": 5.2, "active_energy_kcal": 410, "avg_heart_rate": 151, "source": "Watch" }] }
```

`distance_meters`, `duration_seconds` and `duration_minutes` work too. Apps find them with `query_workouts`.

## Readings from anything else

`ShortcutsIngestUrl` takes readings in one simple shape, whatever sent them:

```json
{ "metric": "step_count", "unit": "count",
  "samples": [{ "value": 120, "start": "2026-12-17T09:00:00+13:00", "end": "2026-12-17T09:10:00+13:00", "source": "Watch" }] }
```

Dates need an offset. [The Shortcut guide](iphone-shortcuts.md#how-the-server-reads-the-body) lists the other shapes it accepts and the metric names apps look for. For a device that only exports files, the [add-source skill](../.claude/skills/add-source/SKILL.md) builds an importer.

## An Obsidian vault, a journal, any notes folder

`hooks/push-folder.mjs` sends a folder of Markdown or text files to `CaptureUrl`. It needs only Node.

```bash
npm run pm -- tokens new obsidian --scope ingest --save
node hooks/push-folder.mjs --dir ~/Notes/Vault --source obsidian --skip Private --dry-run
```

Put the address and key in `~/.config/personal-memory/folder.json` as `{"url": "<ApiUrl>", "token": "<key>"}` and `chmod 600` it, or set `PM_URL` and `PM_INGEST_TOKEN`. Drop `--dry-run` when the list looks right.

- Folders starting with `.` (`.obsidian`, `.trash`, `.git`) are always left out. `--skip` leaves out more.
- It remembers what it sent, so the next run sends only new and changed notes. Run it on a schedule with cron, launchd or Task Scheduler.
- A changed note is sent again in full. The earlier copy stays, and so does a note you delete, because nothing in the store is deleted.
- The first run of a big vault takes a while: the store accepts about two notes a second.
- Apps find notes with `search_captures`. A search reads the newest 300 items, so in a big vault, ask about recent notes or a specific one.

A journal app that exports Markdown or text works the same way: point `--dir` at the export folder.

**What you send is kept for good, and every app you've connected can read it.** Leave out anything you may need to delete.

## No phone

Nothing on a phone is required. Your apps read and suggest facts from any computer, coding assistants save their sessions, folders sync from your computer, and the dashboard works in any browser.

## Daily alerts

The daily check emails you when a source goes quiet. It runs `shortcuts-push`, `steps`, `sleep` and `transcripts` unless you choose others, and those assume an iPhone Shortcut and Claude Code. List the ones that fit your setup in `deploy.config.json` and redeploy:

```json
"freshnessChecks": ["health-connect-push", "transcripts"]
```

An empty list turns the source checks off. You're still emailed when facts are waiting for you.
