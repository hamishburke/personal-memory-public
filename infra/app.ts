import * as cdk from 'aws-cdk-lib';
import { loadConfig } from '../src/local/config.ts';
import { BudgetStack, budgetRegion } from './budget-stack.ts';
import { CopyStack } from './copy-stack.ts';
import { PersonalMemoryStack } from './stack.ts';

const config = loadConfig();
const app = new cdk.App();
new PersonalMemoryStack(app, config.stackName, config, {
  env: { account: process.env.CDK_DEFAULT_ACCOUNT, region: config.region },
  description: 'Portable personal memory: raw store, facts, MCP access',
});
// Left out of `cdk deploy --all`: it needs credentials for the other account (docs/runbook.md).
const { secondCopy } = config;
if (secondCopy && process.env.PM_STORE_ACCOUNT) {
  new CopyStack(app, `${config.stackName}Copy`, config, { account: process.env.PM_STORE_ACCOUNT }, {
    env: { account: secondCopy.account, region: secondCopy.region },
    description: 'personal-memory: second copy of raw data and the fact log',
  });
}
const alertRegion = budgetRegion(config);
if (alertRegion) {
  new BudgetStack(app, `${config.stackName}Budget`, config, {
    env: { account: process.env.CDK_DEFAULT_ACCOUNT, region: alertRegion },
    description: 'personal-memory: monthly spending alert',
  });
}
