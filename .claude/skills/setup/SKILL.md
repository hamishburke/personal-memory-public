---
name: setup
description: Set up a new Personal Memory store in the owner's own AWS account, fitted to their phone, AI apps and the data they want to keep. Use when someone asks to install, set up, deploy or get started with Personal Memory, or pastes the setup prompt from the website. Asks about their setup first, then creates only the keys, connections and sources they'll use.
---

# Set up a store

The owner may not use an iPhone, Claude or Claude Code. The README's deploy steps are one setup, the developer's own. Your job is to find out what this person uses and set up that.

Read `AGENTS.md` first. Its invariants and its rules on secrets win over anything here. Any coding assistant can follow this file.

## 1. Ask about their setup

Ask these together, in plain words, before you check or create anything. Offer the examples as choices, and accept "none" or "not sure".

1. **Computer.** Are you on a Mac, Windows or Linux? (You're running on it, so you may already know. Say what you see and ask them to confirm.)
2. **Phone.** iPhone, Android, something else, or no phone?
3. **AI apps.** Which do you want to read your memory? For example Claude (web, desktop, phone or Claude Duet), ChatGPT, Claude Code, Codex, Gemini CLI, Cursor, Antigravity, Hermes Agent, or something else.
4. **What to keep.** Beyond the facts the apps suggest, what do you want in it? For example health readings, notes and links from the phone, journal entries, an Obsidian vault or other notes folder, conversations with coding assistants, or anything else they can get as text or a file.
5. **Alerts.** Which email address, if any, for alerts? (Optional.)

Don't guess the answers from this repo, from memory or from the developer's setup.

## 2. Turn the answers into a plan

Use this table. Each row the owner needs adds its steps. Leave out every row they don't.

| They said | Add |
|---|---|
| Claude or ChatGPT (including Claude's phone app and Claude Duet), or an app on their computer that signs in to MCP servers (Claude Code, Codex, Gemini CLI, Cursor, VS Code) | Google sign-in: `webOwner` in the config, then `node scripts/connect-google.mjs`. They add `HostedMcpUrl`. Details in `docs/web-access.md` and `docs/apps.md`. |
| Any app with an app key: Claude Code, Codex, Gemini CLI, Cursor, Antigravity, Hermes Agent, anything that can add a remote MCP server with a header | One MCP key each: `npm run pm -- tokens new <app> --scope mcp --save`. Connect it with `McpUrl` and the header, as `docs/apps.md` says. |
| Another web app that signs in to MCP servers | Google sign-in, plus its exact return address under `oauthApps` in the config (`docs/apps.md`). Ask them for the address from the app's own guide; don't guess it. |
| Claude Code sessions | An ingest key `claude-code-hook` and the hook in the README. |
| Another coding assistant's sessions | An ingest key `<app>-hook`, and `hooks/push-transcript.mjs --harness <app>` from that app's end-of-session hook or a scheduled job. Ask where the app keeps its session files; don't assume. |
| iPhone, health readings | An ingest key `iphone`, then `docs/iphone-shortcuts.md`. Health Auto Export is the paid alternative. |
| Android, health readings or workouts | An ingest key `android`, then the Health Connect Webhook steps in `docs/phones.md`. Add `health-connect-push` to `freshnessChecks`. |
| Notes, links or journal entries from a phone or a script | An ingest key named for the sender, and `/ingest/capture` as `docs/phones.md` says. |
| An Obsidian vault, journal export or other notes folder | An ingest key `obsidian` (or named for the folder), then `hooks/push-folder.mjs` as `docs/phones.md` says, with a dry run first. Offer to schedule it with cron, launchd or Task Scheduler, and ask before installing anything. |
| Exports, a device's files or anything else | After the store is running, use the `add-source` skill. Don't build importers during setup. |
| No phone | Nothing to add. |

Then work out the config:

- `freshnessChecks`: the daily alert checks that fit their sources. `shortcuts-push`, `steps` and `sleep` only if an iPhone Shortcut sends health readings. `health-connect-push` for Health Connect on Android. `transcripts` only if Claude Code saves sessions. With none of those, `[]`, or they'll get an overdue email every day.
- `alertEmail` if they gave one.
- An owner key `phone` only if they won't use Google sign-in. It approves facts on the token review page. Never put it into an app.

Show the owner the plan: what you'll create, which keys, and what each one is for. Wait for their OK.

## 3. Check the machine

- Node 22 or newer.
- The AWS CLI, signed in. `aws sts get-caller-identity` must not end in `:root`. If it does, stop and help them sign in as an admin user.
- Their region, as the README's [Deploy to AWS](../../../README.md#deploy-to-aws) describes. On AWS's Free plan, warn them about the six-month limit before they rely on it.

If they only have a phone, setup can't run there yet. The ready-made install file in `docs/install-file.md` runs from the AWS console in a browser, but it isn't released. Tell them, and stop.

## 4. Deploy

Follow the README's deploy steps, with your plan in place of its example keys:

1. `cp deploy.config.example.json deploy.config.json`, then set `region`, `timeZone`, `alertEmail`, `freshnessChecks` and, for Claude or ChatGPT, `webOwner`. You may not be allowed to read the file back, so write it in one go and show the owner what you wrote, without any keys.
2. Create each key from the plan with `--save`. Never print one, and never read `~/.config/personal-memory/tokens.json` into the chat.
3. Bootstrap CDK, deploy, then run the live check. If there's no `mcp:claude-code` or `ingest:claude-code-hook` key, tell the check which to use: `PM_LIVE_MCP_KEY=<app> PM_LIVE_INGEST_KEY=<name> npm run live-check`.

Deploying needs the owner's go-ahead each time.

## 5. Connect what they chose

Walk them through each row of the plan, one at a time:

- **Google sign-in.** The owner runs `node scripts/connect-google.mjs` in their own terminal, because it asks them to paste the client ID. It opens their browser on macOS, Windows or Linux, and prints the address if it can't. Then they add `HostedMcpUrl` as a connector in Claude or ChatGPT, as `docs/apps.md` says.
- **Apps with a key.** Give them the `McpUrl` and the header shape from `docs/apps.md`, and point them to their app's own MCP guide. They copy the key themselves.
- **Phone and other senders.** Start every sender with `?dryRun=1`, and take it off once the reply looks right.

## 6. Finish

Tell them:

- the dashboard or review address, and that only they can approve a fact
- which apps and sources are connected, and which are left for later
- that anything else they want to keep can come in through the `add-source` skill: a journal, an Obsidian vault, bank exports, a tracker's files
