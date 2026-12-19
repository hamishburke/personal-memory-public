# Security

Please don't open a public issue for a security problem.

Report it privately through GitHub: open the repository's **Security** tab and choose **Report a vulnerability**, or go to [the private report form](https://github.com/hamishburke/personal-memory-public/security/advisories/new). Include what you found, how to reproduce it, and what someone could do with it. Leave out real personal data and working tokens.

This is a personal project, so there's no guaranteed response time and no bounty. Only the latest version on `main` gets fixes.

## What matters most

- A way to read or change someone's store without one of their tokens.
- A token doing more than its scope allows, such as a connected app approving a fact or an upload token reading anything.
- A proposal's text running as code on the review page or dashboard.
- Health data, tokens or fact text ending up in logs or emails.

If you run your own store and think a token has leaked, remove its line from `deploy.config.json` and run `npm run deploy`. That token stops working as soon as the deploy finishes.
