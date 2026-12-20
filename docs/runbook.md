# Runbook

Short instructions for the jobs that come up after setup. Coming back after a long break? Start with [return.md](return.md) instead.

Before anything that changes AWS, run `aws sts get-caller-identity` and check the account. Deploy as an admin user, never as root.

## Redeploy

```bash
npm run check
```

```bash
npm run deploy
```

```bash
npm run live-check
```

`npx cdk diff` shows what a deploy would change. Stop if it wants to replace or remove `Data`, `DataKey` or `Facts`.

## Replace a token

Use this on a schedule, or when a device changes hands. The old token keeps working until the last step, so nothing breaks in between.

1. Add a new token beside the old one, then run `npm run deploy`:

```bash
npm run pm -- tokens rotate iphone --scope ingest --save
```

2. Copy the new value from `~/.config/personal-memory/tokens.json` to the device. The old value stays there as `ingest:iphone:previous`.
3. Check that the device works, then remove the old token and run `npm run deploy` again:

```bash
npm run pm -- tokens revoke iphone --scope ingest --old
```

**If a token leaked,** don't rotate. Revoke it without `--old`, deploy straight away, then make a new one with `tokens new`. Until the deploy finishes, the leaked token still works.

## Second copy in another account

Without this, one set of admin credentials can delete everything. The copy holds `raw/` and `facts/`, which nothing can rebuild. It doesn't hold the series or the facts table, which are rebuilt from those two.

The store can add to the copy but can't read it or delete from it, and deletes are never passed on. Object Lock keeps each object for a year, unless someone with admin access to the copy's account deliberately bypasses it. **These steps are tested in code, but nobody has run them on real accounts yet.**

You need a second AWS account with its own sign-in. Keep that sign-in off the machine you use every day, or the copy protects you from less.

1. Add this to `deploy.config.json`, with the second account's id and a region other than the store's:

```json
"secondCopy": { "account": "<copy-account-id>", "region": "<copy-region>" }
```

2. Signed in to the **second** account, bootstrap it and deploy the copy. `PM_STORE_ACCOUNT` is the account your store is in:

```bash
npx cdk bootstrap aws://<copy-account-id>/<copy-region>
```

```bash
PM_STORE_ACCOUNT=<store-account-id> npx cdk deploy PersonalMemoryCopy
```

3. Add its two outputs to `secondCopy` in `deploy.config.json`: `CopyBucketArn` as `bucketArn`, and `CopyKeyArn` as `keyArn`.
4. Signed in to the **store's** account again, run `npm run deploy`. New objects are copied from now on.
5. Copy what was already there, once. In the S3 console, open **Batch Operations** → **Create job**, choose **Create manifest using S3 Replication configuration**, pick the data bucket, and choose **Replicate**. AWS charges for the job and for each object.
6. Check that it worked. An object's **Replication status** in the store should say `COMPLETED`, and the same key should be in the copy.

The ready-made install file has no setting for this yet.

## Restore from the copy

Practise this before you need it. Signed in to the second account:

1. Download `raw/` and `facts/` into a new, empty, private folder, keeping the paths:

```bash
aws s3 sync s3://<copy-bucket>/ /absolute/path/to/new-store
```

2. Follow [If the derived views are missing](return.md#if-the-derived-views-are-missing) to rebuild the facts and series from that folder.
3. Compare with the live store: the number of facts by status, and daily steps for a few days you choose. A rebuild that finishes isn't proof on its own.

## Add a source

1. Write the payload to `raw/<source>/` before interpreting it.
2. Add a normaliser with a version constant, and stamp the version on what it produces.
3. Add `?dryRun=1`, which replies with what was understood and stores nothing.
4. Add it to `pm series rebuild`, with a test that a rebuild gives the same answer from raw alone.
5. If it should arrive regularly, add it to the freshness check in `src/monitor/freshness.ts`.
6. Give the ingest Lambda write access to that one prefix, give the route its own limit in `infra/stack.ts`, and extend `test/stack.test.ts`.

## See what a new normaliser changed

Every row made since decision 52 has a `normaliser` column. After `npm run pm -- series rebuild --aws`, this lists anything not yet re-derived:

```sql
SELECT normaliser, metric, count(*) FROM health_metrics GROUP BY 1, 2 ORDER BY 1, 2
```

Rows written before then show an empty value until the next rebuild.
