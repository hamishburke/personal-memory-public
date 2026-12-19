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
