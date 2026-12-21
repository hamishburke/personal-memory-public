# Which checkout owns this deployment?

Use the public repository for the product and for installations created from this source. Keep each instance’s deployment configuration, credentials and operational instructions separate. The website has its own stack in `site-infra`.

## Before deployment

Use the AWS profile for the intended account. Run `aws sts get-caller-identity` and check the account and role. Use `npx cdk diff` before `npm run deploy`. Stop if an update would remove access, replace storage or change the owner unexpectedly.

The CDK app checks for a configuration file, access settings, a non-root identity matching the CDK account, and an existing stack’s `DeploymentSource` output. It checks the store and any enabled budget before building either. The second-copy command checks only the copy in its own account. A new stack gets the public source marker. A private marker cannot be adopted. Failed lookups stop deployment.

Use `npm run synth` for offline builds and tests. Those templates contain an always-failing CloudFormation rule and cannot be deployed as saved assemblies.

## Updating an older public source installation

An unmarked stack is ambiguous. First verify the original repository, target account and region, the owner, and the saved keys. If this is a personal deployment maintained in another repository, return there. Do not adopt a separate instance just because its name matches.

For a confirmed older public source installation only, copy its full stack ARN from CloudFormation. Include the budget stack’s own ARN if it already exists. Supply the exact comma-separated list to each command for this one migration.

```sh
PM_ADOPT_STACK_ARN='<store-stack-arn>,<budget-stack-arn>' npx cdk diff
PM_ADOPT_STACK_ARN='<store-stack-arn>,<budget-stack-arn>' npm run deploy
```

Omit the comma and budget ARN if there is no existing budget. After a successful deployment the output identifies the public installation. No adoption setting is needed again.

This is an accident guard in the updated CDK app. Older checkouts, separately built install templates and direct AWS API calls do not run this check. Use separate AWS accounts or deployment roles with restricted permissions for stronger isolation. The marker identifies the deployment source, not an individual clone.
