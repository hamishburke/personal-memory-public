import * as cdk from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { BudgetStack, budgetRegion } from '../infra/budget-stack.ts';
import { DEFAULTS } from '../src/local/config.ts';

const synth = (overrides: Partial<typeof DEFAULTS> = {}) =>
  Template.fromStack(new BudgetStack(new cdk.App(), 'B', { ...DEFAULTS, alertEmail: 'owner@example.com', ...overrides }, { env: { account: '111111111111', region: 'us-east-1' } }));

describe('budget stack', () => {
  it('a monthly cost budget scoped to the deployment region, $5 by default', () => {
    const budget = synth().findResources('AWS::Budgets::Budget');
    const [b] = Object.values(budget);
    expect(b!.Properties.Budget).toMatchObject({
      BudgetType: 'COST',
      TimeUnit: 'MONTHLY',
      BudgetLimit: { Amount: 5, Unit: 'USD' },
      CostFilters: { Region: ['ap-southeast-6'] },
    });
  });

  it('emails at 80% and 100% of actual spend and when the forecast passes 100%', () => {
    const [b] = Object.values(synth({ monthlyBudgetUsd: 12 }).findResources('AWS::Budgets::Budget'));
    expect(b!.Properties.Budget.BudgetLimit.Amount).toBe(12);
    const notes = b!.Properties.NotificationsWithSubscribers as { Notification: Record<string, unknown>; Subscribers: unknown[] }[];
    expect(notes.map((n) => [n.Notification.NotificationType, n.Notification.Threshold]).sort()).toEqual([['ACTUAL', 100], ['ACTUAL', 80], ['FORECASTED', 100]]);
    for (const n of notes) {
      expect(n.Notification).toMatchObject({ ComparisonOperator: 'GREATER_THAN', ThresholdType: 'PERCENTAGE' });
      expect(n.Subscribers).toEqual([{ SubscriptionType: 'EMAIL', Address: 'owner@example.com' }]);
    }
  });

  it('creates nothing without an alert email', () => {
    synth({ alertEmail: undefined }).resourceCountIs('AWS::Budgets::Budget', 0);
  });

  it('lives in the deployment region where AWS confines new accounts to it, else us-east-1', () => {
    const region = (r: string) => budgetRegion({ ...DEFAULTS, alertEmail: 'owner@example.com', region: r });
    expect(region('ap-southeast-2')).toBe('ap-southeast-2');
    expect(region('us-east-2')).toBe('us-east-2');
    expect(region('ap-southeast-6')).toBe('us-east-1');
    expect(region('eu-north-1')).toBe('us-east-1');
  });

  it('is left out when there is no alert email or the limit is 0', () => {
    expect(budgetRegion({ ...DEFAULTS, alertEmail: undefined })).toBeUndefined();
    expect(budgetRegion({ ...DEFAULTS, alertEmail: 'owner@example.com', monthlyBudgetUsd: 0 })).toBeUndefined();
  });
});
