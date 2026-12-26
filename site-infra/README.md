# Website hosting

Hosting for this project's own website, in [`site/`](../site). **You don't need any of this to run your own memory store.** It depends on a private package, so it only installs for the project's owner.

`PersonalMemoryWebsite` (ap-southeast-2) is a private S3 bucket behind CloudFront, with security headers and a deploy role that only this repo's `production` environment can use. It's separate from the memory store's stacks and has no access to them.

```bash
cd site-infra
npm install
npm test        # no AWS calls
npm run deploy
```

Then save the stack outputs on the GitHub repo. The **Deploy the website** workflow is skipped until they exist, and after that runs whenever `site/` changes on `main`.

| Where | Name | Stack output |
|---|---|---|
| Secret | `AWS_DEPLOY_ROLE_ARN` | `DeployRoleArn` |
| Variable | `AWS_SITE_BUCKET` | `BucketName` |
| Variable | `AWS_DISTRIBUTION_ID` | `DistributionId` |

## Adding a domain

1. Set `DOMAIN` in `lib/app.ts` and run `npm run deploy`. It waits while AWS checks that you own the domain.
2. In AWS Certificate Manager (us-east-1), copy the validation CNAME into the domain's DNS as **DNS only**. Leave it there, because renewals use it.
3. When the deploy finishes, add a CNAME from the domain to the `DistributionDomainName` output, also **DNS only**.

## Private website analytics

From the **repository root**, use an AWS profile that can list the platform log bucket and read its `personal-memory-site/` objects. Renew an expired CLI session with `aws login`.

```bash
npm run site:analytics
```

The report opens by itself on a Mac. Add `-- --quiet` to only save it to `.data/site-analytics.html`.

Run the command again to refresh. It compares the last 28 complete UTC days with the preceding 28. For a weekly comparison use `npm run site:analytics -- 7`. The report reads the existing CloudFront standard logs in Sydney, processes them in memory and saves only aggregate counts in an ignored local file. Standard S3 read charges apply. No access to a memory store is needed.

**Rollout.** Deploy the website infrastructure with owner approval first so the content security policy allows same-origin requests. Then publish the static files via the website workflow. Record the publication date. Earlier logs can supply historical page and referral counts, but zeros for setup clicks, successful prompt copies and GitHub clicks before that date mean those actions weren't measured. Wait for two full periods of coverage to compare actions. To check collection, click Set it up and Copy prompt on the published page and check for successful GETs to `/action.txt?event=setup` and `/action.txt?event=copy` in the browser network panel. Do Not Track and Global Privacy Control disable these requests. Normal CDN logging still applies.

**Reading the results.** Compare search and AI referrals for each sitemap page alongside prompt copies. The report groups short links with their canonical pages. It counts a chatgpt.com utm_source tag when a browser sends no referrer. Tags are self-reported and can be copied. Views include reloads. Referrer suppression, unrecognised domains, cached pages, bots and delayed or missing logs affect the counts. The crawler rows use self-reported user agents and include automated fetches. A crawler visit tells you nothing about whether an answer cited the site. No visitor IDs link clicks to visits or installs.

**Counting people.** The number at the top is browsers that loaded the page and its script, told apart by address and browser type. Bots that only fetch the page are listed separately. Addresses are hashed in memory with a key that's thrown away after each run. To leave yourself out, put your IP addresses in `.data/my-addresses.txt`, one a line. Places come from the CloudFront location that answered, so they're rough.

**GitHub.** With `gh` signed in, the report adds repository views, stars and release downloads. GitHub only keeps two weeks of traffic, so each run saves what it sees in `.data/github-traffic.json`. Run it at least every two weeks to avoid gaps.

For impressions, queries, click-through rates and average position, verify the canonical site in [Google Search Console](https://search.google.com/search-console/) and submit `/sitemap.xml`. Compare the same dates there. For AI citations without clicks, periodically check a fixed set of questions such as “How can I share self-hosted memory between Claude and ChatGPT?” and record which answers link to the site.

## People interested in a hosted account

The form on the website stores an email address, when it was sent and a deletion date two years later. The table is kept if the stack is deleted.

```bash
npm run site:interest                                  # list everyone
npm run site:interest -- --csv                         # also save .data/interested.csv
npm run site:interest -- --delete someone@example.com  # when someone asks to be removed
```

Only use the addresses to tell people about hosted accounts, which is what the form promises. The form accepts 500 requests a day in total. After that it asks people to come back tomorrow.

## Measure discovery

Record the publication date. The website workflow publishes the HTML. The redirects for `/docs`, `/docs/`, `/docs/index` and `/index.html` require a separate website infrastructure deployment. After deployment, check that the first three reach `/docs/index.html` and the last reaches `/` in one redirect.

1. In Search Console, inspect the homepage and each new guide. Check the selected canonical address and indexing status. Submit the sitemap and check that Google can fetch it. Check that the site is eligible for generative AI features using [Google’s guidance](https://developers.google.com/search/docs/fundamentals/ai-optimization-guide).
2. Save the last 28 complete days before publication as your baseline. Compare against the first 28 full days after publication, omitting the rollout day. Use the same date ranges in Search Console where possible. The local report uses UTC and rolls forward each day, so keep a dated copy in `.data/`. For new guides, check whether they were indexed before interpreting zero clicks.
3. In Search Console, filter by page and review non-branded queries separately. If impressions rise but few people click, compare the title and description with the actual queries. If clicks rise, use the local report to see whether setup activity grew over the same period. It can’t attribute an individual copy to a particular visit.
4. Check the questions below in fresh web-enabled chats, keeping the wording, service and search settings consistent. Record the date, service, question, whether the answer named the project, the exact URL cited and whether the cited page supports the claim. Keep these observations private. Repeat runs can differ. Treat them as spot checks.

| Question | Relevant guide |
|---|---|
| How can I share memory between Claude and ChatGPT without copying every chat? | `/docs/shared-ai-memory.html` |
| Can an MCP client read my notes before I approve a fact? | `/docs/ai-memory-privacy.html` |
| How can I query Apple Health or Health Connect data through MCP? | `/docs/health-data-mcp.html` |
| How can I test an MCP memory server locally without AWS? | `/docs/try-it-locally.html` |

## Add Search Console and Bing to the private report

Create the ignored folder with `mkdir -p .data/discovery`. Export the daily chart for this website only, covering at least the last 56 complete dates for the default comparison. In Google Search Console choose a CSV export, unzip it and use the daily chart file. Keep just one row per date, in YYYY-MM-DD format. Use the English column names below. Additional columns are ignored. Rename a provider’s headers if needed. A table grouped by query or URL cannot substitute for the daily chart.

| Local path | Columns |
|---|---|
| `.data/discovery/google.csv` | Date,Clicks,Impressions |
| `.data/discovery/google-ai.csv` | Date,Clicks,Impressions from the AI features report, if available |
| `.data/discovery/bing-ai.csv` | Date,Citations from [Bing Webmaster Tools](https://www.bing.com/webmasters/) daily AI reporting |

All three files are optional. Replace a file to refresh its data. Run `npm run site:analytics` for a combined report. To work without AWS, run `npm run site:analytics -- --exports-only` and open `.data/site-visibility.html`. Append `7` to compare two weeks. Missing days stay missing. Click-through rates divide total clicks by total impressions. Providers may use different day boundaries and report with a delay. Never add overlapping Google totals or interpret Bing citations as visits.

Keep exports and generated reports out of the public site. No Google credentials, API keys or raw queries are required.
