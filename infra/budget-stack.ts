import * as cdk from 'aws-cdk-lib';
import * as budgets from 'aws-cdk-lib/aws-budgets';
import type { Construct } from 'constructs';
import type { DeployConfig } from '../src/local/config.ts';

/**
 * AWS's simplified accounts can only use the one region they're given, so
 * us-east-1 is closed to them. These are the ones where CloudFormation can
 * create a budget. The third, eu-north-1, can't: there the alert has to be off.
 */
const OWN_REGION = ['us-east-2', 'ap-southeast-2'];

/** Where the spending alert goes, or undefined when it's turned off. */
export function budgetRegion(config: DeployConfig): string | undefined {
  if (!config.alertEmail || config.monthlyBudgetUsd === 0) return undefined;
  return OWN_REGION.includes(config.region) ? config.region : 'us-east-1';
}

/**
 * A spending alert for this deployment. AWS Budgets has no CloudFormation
 * support in ap-southeast-6, so this is a small stack of its own, deployed to
 * the region budgetRegion() picks. It is
 * scoped to the deployment's region rather than the `project` cost tag,
 * which would need activating account-wide first; nothing else runs there.
 */
export class BudgetStack extends cdk.Stack {
  constructor(scope: Construct, id: string, config: DeployConfig, props?: cdk.StackProps) {
    super(scope, id, props);
    if (!config.alertEmail) return;
    const subscribers = [{ subscriptionType: 'EMAIL', address: config.alertEmail }];
    const at = (notificationType: 'ACTUAL' | 'FORECASTED', threshold: number) => ({
      notification: { notificationType, threshold, comparisonOperator: 'GREATER_THAN', thresholdType: 'PERCENTAGE' },
      subscribers,
    });
    new budgets.CfnBudget(this, 'MonthlyBudget', {
      budget: {
        budgetName: `${config.stackName}-monthly`,
        budgetType: 'COST',
        timeUnit: 'MONTHLY',
        budgetLimit: { amount: config.monthlyBudgetUsd ?? 5, unit: 'USD' },
        costFilters: { Region: [config.region] },
      },
      notificationsWithSubscribers: [at('ACTUAL', 80), at('ACTUAL', 100), at('FORECASTED', 100)],
    });
    cdk.Tags.of(this).add('project', 'personal-memory');
  }
}
