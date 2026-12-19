import * as cdk from 'aws-cdk-lib';
import { loadConfig } from '../src/local/config.ts';
import { BudgetStack } from './budget-stack.ts';
import { PersonalMemoryStack } from './stack.ts';

const config = loadConfig();
const app = new cdk.App();
new PersonalMemoryStack(app, config.stackName, config, {
  env: { account: process.env.CDK_DEFAULT_ACCOUNT, region: config.region },
  description: 'Portable personal memory: raw store, facts, MCP access',
});
// AWS Budgets can only be created by CloudFormation in us-east-1 (among others), not in ap-southeast-6.
new BudgetStack(app, `${config.stackName}Budget`, config, {
  env: { account: process.env.CDK_DEFAULT_ACCOUNT, region: 'us-east-1' },
  description: 'personal-memory: monthly spending alert',
});
