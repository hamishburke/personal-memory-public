# Install without building anything

Each release has a ready-made CloudFormation template, `personal-memory.template.json`. It sets up the same store as `npm run deploy`, in any region your account can use, without Node, CDK or a terminal.

**There's no published release yet**, so for now follow [Deploy to AWS](../README.md#deploy-to-aws). These steps have been tested in code, but not yet on a real AWS account.

## Install

1. Download `personal-memory.template.json` from the [latest release](https://github.com/hamishburke/personal-memory-public/releases/latest).
2. In the AWS console, switch to the region you want, then open **CloudFormation** and choose **Create stack**. Upload the file.
3. Name the stack `PersonalMemory`, and enter your time zone and the email address for alerts. Everything else is optional.
4. Tick the box that lets CloudFormation create IAM roles, and create the stack.
5. When it finishes, open the **Outputs** tab. `ReviewUrl` is where you approve facts, and `McpUrl` is the address for your apps.
6. Your tokens are in **Systems Manager**, under **Parameter Store**, at the path shown as `TokenPath`. Claude Code uses `mcp/claude-code`. Without Google sign-in, `ReviewUrl` is a token review page: open `owner/phone`, choose to show the decrypted value, and use it to sign in there. Don't give that one to an app.

To update, choose **Update** on the stack and upload the template from a newer release. Your data and tokens stay as they are.

## What it does in your account

A small installer function downloads the release's code from GitHub and checks each file against the SHA-256 written in the template. If any file differs, it installs nothing. It also creates your tokens in your own Parameter Store and gives CloudFormation only their hashes.

The installer can write to the bucket that holds the code, manage its own tokens, and change its own spending alert. It can't reach your records. No role in the template can be used by another AWS account, ours included.

You're still trusting the code in the release, since it runs where your records are. To check that a file was built by this repository's public workflow:

```bash
gh attestation verify personal-memory.template.json --repo hamishburke/personal-memory-public
```

## Spending alert

`MonthlyBudgetUsd` emails you as this region's AWS cost for the month nears that amount. It's 5 US dollars unless you change it, 0 turns it off, and it needs `AlertEmail`. Some new AWS accounts may not allow it. The install still finishes, and the `SpendingAlert` output says whether the alert is on.

## Google sign-in and the dashboard

These are optional, and off unless you enter `GoogleEmail`. That's the one Google account allowed to sign in. They add the dashboard, and an address for connecting Claude or ChatGPT on the web.

1. Install or update the stack with `GoogleEmail` filled in.
2. Copy `WebOrigin` from the **Outputs** tab.
3. In [Google Auth Platform](https://console.cloud.google.com/auth/clients/create), create a **Web application** client. Add `WebOrigin` as an authorised JavaScript origin, with no slash at the end. Leave the redirect URIs empty.
4. Copy the client ID, not the secret. Update the stack again, keep the same template, and paste it into `GoogleClientId`.
5. Open `WebOrigin` and sign in.

With Google sign-in on, you approve facts on the dashboard, `ReviewUrl` and the daily email link to it, and the token review page is removed. Clearing `GoogleEmail` brings the token page back.

[web-access.md](web-access.md) covers connecting Claude and ChatGPT. Clearing `GoogleEmail` later removes the dashboard and sign-in, and your records stay.

## Move an existing store

A store made with `npm run deploy` can switch to the install file where it is. Nothing is copied: the template has the same resources under the same names, so CloudFormation keeps your bucket, key and facts table. `test/release.test.ts` checks this, but **nobody has done it on a real account yet**. Try it on a store you can afford to lose first.

1. Check out the version you're moving to and run `npm run deploy`, so that only the way it's installed changes.
2. Run `npm run pm -- move-plan`. It changes nothing. It prints the value for each setting, including the hashes of your tokens so that your devices keep working, and says what you'd lose.
3. In CloudFormation, open your stack and create a **change set** with the new template and those values. Don't execute it yet.
4. Look through the change set. Stop if it says **Replacement: True** or **Remove** for `Data`, `DataKey` or `Facts`. The only things it should remove are the email subscription and `CDKMetadata`.
5. Execute it, then run `npm run live-check`.
6. Update the stack once more with your `AlertEmail`, and confirm the email AWS sends. It's a separate step so that the old subscription is gone before the new one is made. You get no alerts in between.

Leave `MonthlyBudgetUsd` at 0 if you have a `PersonalMemoryBudget` stack, since that one keeps working. The installer also creates a new set of tokens, which work alongside your own. To go back, run `npm run deploy` again and confirm the email once more.

## Differences from `npm run deploy`

- Raw health readings stay off for agents in the cloud, and there's no setting to turn them on.
- The dashboard can't receive reports from your GitHub repositories.
- Deleting the stack keeps your data, like the normal deploy, but deletes the tokens the installer made.

## Making a release

Set the version in `package.json`, merge it, then push a matching tag such as `v0.2.0` from `main`. The `Build a release` workflow runs every check, builds the files and creates a draft release. Look it over, then publish it. The template downloads its code from that release, so it can't be installed while the release is a draft. To build the same files locally, run `npm run build:release`.
