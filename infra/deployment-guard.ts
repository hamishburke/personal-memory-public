import { CloudFormationClient, DescribeStacksCommand, type Stack } from '@aws-sdk/client-cloudformation';
import { GetCallerIdentityCommand, STSClient } from '@aws-sdk/client-sts';
import type { DeployConfig } from '../src/local/config.ts';

export const SOURCE = 'personal-memory-public-v1';
type Target = { account: string; region: string; name: string };

export function guardConfig(config: DeployConfig, present: boolean) {
  if (!present) throw Error('Missing deploy.config.json. Use the checkout that owns this instance. For offline checks run npm run synth.');
  if (!config.webOwner?.trim() && !config.ownerTokens.length && !config.mcpTokens.length && !config.ingestTokens.length) {
    throw Error('Refusing a deployment without configured access. Check your deployment config and saved keys.');
  }
  if (!/^[a-zA-Z][a-zA-Z0-9-]{0,127}$/.test(config.stackName)) throw Error('Invalid stack name.');
}

export function guardTarget(target: Target, stack?: Pick<Stack, 'StackId' | 'Outputs'>, adopt?: string) {
  if (!stack) return;
  const { account, region, name } = target;
  const [, , service, actualRegion, actualAccount, resource] = stack.StackId?.split(':') ?? [];
  if (service !== 'cloudformation' || actualAccount !== account || actualRegion !== region ||
      !resource?.startsWith('stack/' + name + '/')) throw Error('Stack identity does not match the deployment target.');
  const source = stack.Outputs?.find(o => o.OutputKey === 'DeploymentSource')?.OutputValue;
  if (source === SOURCE) return;
  if (source) throw Error(`${name} belongs to another deployment. Use its original repository.`);
  if (adopt !== stack.StackId) throw Error(`Refusing to overwrite unmarked stack ${name} in ${region}. Use its original repository. For an older public installation see docs/deployment.md.`);
}

export async function inspectTarget(target: Target, adopt?: string) {
  const { account, region, name } = target;
  const identity = await new STSClient({ region }).send(new GetCallerIdentityCommand({}));
  if (!account || identity.Account !== account || !identity.Arn || identity.Arn.endsWith(':root')) {
    throw Error('Use a non-root AWS identity matching the CDK target account. Set AWS_PROFILE before running CDK.');
  }
  const cfn = new CloudFormationClient({ region });
  let found;
  try {
    found = await cfn.send(new DescribeStacksCommand({ StackName: name }));
  } catch (error) {
    // Never interpret an auth failure, throttle or general validation error as a new stack.
    if (error instanceof Error && error.name === 'ValidationError' &&
        error.message === `Stack with id ${name} does not exist`) return;
    throw error;
  }
  if (found.Stacks?.length !== 1) throw Error('Cannot establish the existing stack identity.');
  guardTarget(target, found.Stacks[0], adopt);
}
