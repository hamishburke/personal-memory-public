import * as cdk from 'aws-cdk-lib';
import { existsSync } from 'node:fs';
import { guardConfig, inspectTarget, SOURCE } from './deployment-guard.ts';
import { CONFIG_PATH, loadConfig } from '../src/local/config.ts';
import { BudgetStack, budgetRegion } from './budget-stack.ts';
import { CopyStack } from './copy-stack.ts';
import { PersonalMemoryStack } from './stack.ts';

const config = loadConfig();
const app = new cdk.App();
const preview = app.node.tryGetContext('pm-offline') === 'true';
const account = process.env.CDK_DEFAULT_ACCOUNT;
const { secondCopy } = config;
const copyOnly = !!process.env.PM_STORE_ACCOUNT;
const alertRegion = budgetRegion(config);

if (!preview) {
  guardConfig(config, existsSync(CONFIG_PATH));
  if (!account) throw Error('CDK could not determine the AWS account. Check AWS_PROFILE and sign in.');
  const targets = copyOnly
    ? [{ name: config.stackName + 'Copy', region: secondCopy?.region, account: secondCopy?.account }]
    : [{ name: config.stackName, region: config.region, account },
      ...(alertRegion ? [{ name: config.stackName + 'Budget', region: alertRegion, account }] : [])];
  for (const target of targets) {
    if (!target.region || target.account !== account) throw Error('Check the target account and region for this deployment.');
    await inspectTarget({ name: target.name, region: target.region, account }, process.env.PM_ADOPT_STACK_ARN?.split(',').find(arn => arn.includes('/' + target.name + '/')));
  }
}

if (!copyOnly) new PersonalMemoryStack(app, config.stackName, config, {
  env: { account: process.env.CDK_DEFAULT_ACCOUNT, region: config.region },
  description: 'Portable personal memory: raw store, facts, MCP access',
});
// Left out of `cdk deploy --all`: it needs credentials for the other account (docs/runbook.md).
if (secondCopy && process.env.PM_STORE_ACCOUNT) {
  new CopyStack(app, `${config.stackName}Copy`, config, { account: process.env.PM_STORE_ACCOUNT }, {
    env: { account: secondCopy.account, region: secondCopy.region },
    description: 'personal-memory: second copy of raw data and the fact log',
  });
}
if (!copyOnly && alertRegion) {
  new BudgetStack(app, `${config.stackName}Budget`, config, {
    env: { account: process.env.CDK_DEFAULT_ACCOUNT, region: alertRegion },
    description: 'personal-memory: monthly spending alert',
  });
}

for (const stack of app.node.children.filter(cdk.Stack.isStack)) {
  new cdk.CfnOutput(stack, 'DeploymentSource', { value: SOURCE });
  if (preview) {
    // A saved offline assembly must never be deployable via cdk --app cdk.out.
    new cdk.CfnRule(stack, 'OfflinePreviewOnly', { assertions: [{
      assert: cdk.Fn.conditionEquals('offline', 'deploy'),
      assertDescription: 'Offline synthesis only. Run npm run deploy for ownership checks.',
    }] });
  }
}
