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
open .data/site-analytics.html
```

Run the command again to refresh. It compares the last 28 complete UTC days with the preceding 28. For a weekly comparison use `npm run site:analytics -- 7`. The report reads the existing CloudFront standard logs in Sydney, processes them in memory and saves only aggregate counts in an ignored local file. Standard S3 read charges apply. No access to a memory store is needed.

**Rollout.** Deploy the website infrastructure with owner approval first so the content security policy allows same-origin requests. Then publish the static files via the website workflow. Record the publication date. Earlier logs can supply historical page and referral counts, but zeros for setup clicks, successful prompt copies and GitHub clicks before that date mean those actions weren't measured. Wait for two full periods of coverage to compare actions. To check collection, click Set it up and Copy prompt on the published page and check for successful GETs to `/action.txt?event=setup` and `/action.txt?event=copy` in the browser network panel. Do Not Track and Global Privacy Control disable these requests. Normal CDN logging still applies.

**Reading the results.** Look for increases in search and AI referrals alongside prompt copies. Views include reloads. Referrer suppression, unrecognised domains, cached pages, bots and delayed or missing logs affect the counts. The crawler rows use self-reported user agents and include automated fetches. A crawler visit tells you nothing about whether an answer cited the site. No visitor IDs link clicks to visits or installs.

For impressions, queries, click-through rates and average position, verify the canonical site in [Google Search Console](https://search.google.com/search-console/) and submit `/sitemap.xml`. Compare the same dates there. For AI citations without clicks, periodically check a fixed set of questions such as “How can I share self-hosted memory between Claude and ChatGPT?” and record which answers link to the site.
