# Returning to personal-memory

If you only want to look at the archive, **do not deploy, rebuild or rotate tokens**. The Mac is a viewer, not the original store. An unavailable dashboard is not evidence of data loss.

## Open the Apple Silicon release

Unzip the trusted release and double-click `standalone.command`. Open http://127.0.0.1:8791. Node and the compiled viewer are included. AWS sign-in is still required for live data. The source checkout is required for dependency audits. The viewer does not contain your records and is not a backup.

To build from the locked checkout on Apple Silicon, run `npm ci`, then `PM_NODE_BINARY=/absolute/path/to/official-node-26/bin/node npm run standalone -- /absolute/new/directory`. Use the verified official distribution with its LICENSE, not a Homebrew binary linked to local libraries. Set the same variable for `npm run check` to exercise the packaging test. The manifest checks file integrity, not publisher identity.

## Encrypted backup of a local snapshot

`python3 scripts/archive.py save /private/snapshot /separate/backup.tar.gpg FULL_PUBLIC_KEY_FINGERPRINT` requires Python 3.9+, GnuPG and a verified public key in the writer keyring. Use a dedicated public-only keyring. Keep the private recovery key separate from AWS, the writer and backup media. Never send keys through chat. Do not use a service-dependent key you could lose with the account.

Supply a trusted, quiescent, complete local copy of the immutable store. Both `raw/` and `facts/log/` must be nonempty. The tool does not download from S3, verify upstream completeness, schedule backups or transfer them off-site. Use a new destination on a private filesystem supporting hard links. Verify every new backup by restoring separately and comparing counts with the source. Protect the archive against replacement: encryption alone does not establish who made it.

`python3 scripts/archive.py restore /separate/backup.tar.gpg /private/new-store` needs the recovery key and enough encrypted local disk space for a temporary plaintext tar and the restored files. The output must not exist. Only restore trusted archives. The tool checks GnuPG success and the SHA-256 inventory before publishing the restored store. The format is standard OpenPGP around a tar with `sha256.json`. Test with `python3 test/archive_test.py` from the checkout.

For a restored copy, set `PM_DATA_DIR` to its absolute path. From the release directory, run `./bin/node cli.mjs facts rebuild` and `./bin/node cli.mjs series rebuild` without `--aws`. The viewer itself still reads the cloud; the local CLI can inspect the restored facts with `./bin/node cli.mjs facts list`.

## Open the viewer from source

Use a trusted copy of the repository, Node 26, npm and the AWS CLI with browser login. From the repository root:

```sh
npm ci --no-audit --no-fund
aws login
aws sts get-caller-identity
```

Check the account and identity privately before continuing. Use the intended account, never root. For a named profile, export `AWS_PROFILE` for the whole shell. The defaults are `PersonalMemory` in `ap-southeast-6`, dates in `Pacific/Auckland`. An existing installation with different settings needs its original non-secret settings restored for both the CLI and the dashboard. Token files are not needed to sign in to AWS. Missing local config can mean missing token labels, not revoked tokens.

```sh
npm run dashboard
```

Open http://127.0.0.1:8791 and keep the terminal running. Stop with Ctrl-C. Keep the viewer on loopback. This fallback builds from source and needs npm packages or a populated cache. It is not a standalone release.

## Check for gaps before trusting the charts

```sh
npm run --silent pm -- freshness --aws
```

Exit 1 can mean stale sources: read the report. A recent upload does not establish recent observations. Check steps and sleep separately from the Shortcut push. A quiet transcript source may simply mean the client was unused. For a gap, check device permissions and automation, preserve the source history, and establish the missing date range before attempting a backfill. Replaying archived data cannot recover observations that never arrived.

## Rehearse offline

Run `PM_FULL_DRILL=1 npm test -- --run test/return-drill.test.ts --hookTimeout=60000` from a source checkout with dependencies installed. This generates synthetic daily uploads spanning two years, checks stale observations and rebuilds two isolated copies. It does not access or verify a real backup.

## If the derived views are missing

First verify the account, region, stack and permissions. Preserve the originals. Use a fresh private directory containing **copies** of `raw/` and `facts/log/` with their original key paths. Never point recovery at a live store or add `--aws` to these commands. Keep the original copy separate, encrypted and unchanged.

```sh
(
  set -eu
  : "${PM_DATA_DIR:?Set PM_DATA_DIR to the absolute path of the isolated working copy}"
  case "$PM_DATA_DIR" in /*) ;; *) exit 1 ;; esac
  export PM_DATA_DIR
  test -d "$PM_DATA_DIR/raw" && test -d "$PM_DATA_DIR/facts/log" || exit 1
  test ! -e "$PM_DATA_DIR/series" || exit 1
  npm run --silent pm -- facts rebuild
  npm run --silent pm -- series rebuild
)
```

`pm series rebuild` processes both health data and shared items. It exits 1 if any object fails. Check each `failed` key against the original inventory. For a missing or unreadable object, check the copy and permissions. For malformed input, inspect the retained upload privately and check which format the importer expects. Keep the original intact. A previously rejected upload can fail on every rebuild until the importer can read it. Retry in a fresh working copy after addressing the cause.

An exit of 0 means no object failures were reported. Compare skipped records, fact status counts and sample dates against an independent baseline. A versioned bucket is not an independent backup. Confirm the copy can be read without the original account or its KMS key. Never commit data, private configuration or credentials.
