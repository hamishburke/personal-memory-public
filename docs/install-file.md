# Install without building anything

Each release has a ready-made CloudFormation template, `personal-memory.template.json`. It sets up the same store as `npm run deploy`, in any region your account can use, without Node, CDK or a terminal.

**There's no published release yet**, so for now follow [Deploy to AWS](../README.md#deploy-to-aws). These steps have been tested in code, but not yet on a real AWS account.

## Install

1. Download `personal-memory.template.json` from the [latest release](https://github.com/hamishburke/personal-memory-public/releases/latest).
2. In the AWS console, switch to the region you want, then open **CloudFormation** and choose **Create stack**. Upload the file.
3. Name the stack `PersonalMemory`, and enter your time zone and the email address for alerts.
4. Tick the box that lets CloudFormation create IAM roles, and create the stack.
5. When it finishes, open the **Outputs** tab. `ReviewUrl` is the page where you approve facts, and `McpUrl` is the address for your apps.
6. Your tokens are in **Systems Manager**, under **Parameter Store**, at the path shown as `TokenPath`. Open `owner/phone`, choose to show the decrypted value, and use it to sign in to the review page. Don't give that one to an app. Claude Code uses `mcp/claude-code`.

To update, choose **Update** on the stack and upload the template from a newer release. Your data and tokens stay as they are.

## What it does in your account

A small installer function downloads the release's code from GitHub and checks each file against the SHA-256 written in the template. If any file differs, it installs nothing. It also creates your tokens in your own Parameter Store and gives CloudFormation only their hashes.

The installer can write to the bucket that holds the code, and manage its own tokens. It can't reach your records. No role in the template can be used by another AWS account, ours included.

You're still trusting the code in the release, since it runs where your records are. To check that a file was built by this repository's public workflow:

```bash
gh attestation verify personal-memory.template.json --repo hamishburke/personal-memory-public
```

## Differences from `npm run deploy`

- There's no spending alert, because CloudFormation can't create one in every region. You can set one up yourself in AWS Budgets.
- It doesn't include the Google sign-in for Claude and ChatGPT on the web, or the dashboard.
- Deleting the stack keeps your data, like the normal deploy, but deletes the tokens.
- Don't switch an existing store to it. Moving between the two hasn't been designed or tested.

## Making a release

Set the version in `package.json`, merge it, then push a matching tag such as `v0.2.0` from `main`. The `Build a release` workflow runs every check, builds the files and creates a draft release. Look it over, then publish it. The template downloads its code from that release, so it can't be installed while the release is a draft. To build the same files locally, run `npm run build:release`.
