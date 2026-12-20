import * as cdk from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { CopyStack } from '../infra/copy-stack.ts';
import { PersonalMemoryStack } from '../infra/stack.ts';
import { DEFAULTS, type DeployConfig } from '../src/local/config.ts';

const STORE = '111111111111';
const OTHER = '222222222222';
const keyArn = `arn:aws:kms:ap-southeast-2:${OTHER}:key/00000000-0000-0000-0000-000000000000`;
const role = `role/${DEFAULTS.stackName}-second-copy-${DEFAULTS.region}`;

const copy = () =>
  Template.fromStack(new CopyStack(new cdk.App(), 'C', DEFAULTS, { account: STORE }, { env: { account: OTHER, region: 'ap-southeast-2' } }));
const store = (secondCopy?: DeployConfig['secondCopy']) =>
  Template.fromStack(
    new PersonalMemoryStack(new cdk.App({ context: { 'aws:cdk:bundling-stacks': [] } }), 'S', { ...DEFAULTS, secondCopy }, { env: { account: STORE, region: DEFAULTS.region } }),
  );
const replication = (t: Template) =>
  Object.values(t.findResources('AWS::S3::Bucket')).map((b) => b.Properties.ReplicationConfiguration).filter(Boolean);

describe('second copy, in the other account', () => {
  it('is kept, versioned, encrypted and locked for a year', () => {
    copy().hasResource('AWS::S3::Bucket', {
      DeletionPolicy: 'Retain',
      Properties: Match.objectLike({
        VersioningConfiguration: { Status: 'Enabled' },
        ObjectLockEnabled: true,
        ObjectLockConfiguration: Match.objectLike({ Rule: { DefaultRetention: { Mode: 'GOVERNANCE', Days: 365 } } }),
      }),
    });
  });

  it('lets the store account in only as its replication role, only to add objects', () => {
    const t = copy();
    for (const [type, field] of [['AWS::S3::BucketPolicy', 'PolicyDocument'], ['AWS::KMS::Key', 'KeyPolicy']] as const) {
      const [r] = Object.values(t.findResources(type));
      const outside = (r!.Properties[field].Statement as { Effect: string; Action: string | string[]; Condition?: unknown }[]).filter((s) => JSON.stringify(s).includes(STORE));
      expect(outside).toHaveLength(1);
      expect(JSON.stringify(outside[0]!.Condition)).toContain(role);
      expect([outside[0]!.Action].flat().filter((a) => /^s3:/.test(a))).toEqual(type === 'AWS::S3::BucketPolicy' ? ['s3:ReplicateObject'] : []);
    }
  });
});

describe('second copy, in the store', () => {
  it('is off by default, and until the other account\'s stack exists', () => {
    for (const c of [undefined, { account: OTHER, region: 'ap-southeast-2' }]) {
      const t = store(c);
      expect(replication(t)).toEqual([]);
      expect(JSON.stringify(t.toJSON())).not.toContain('second-copy');
    }
  }, 120_000);

  it('copies raw/ and facts/ only, never a delete, with a role that cannot delete', () => {
    const t = store({ account: OTHER, region: 'ap-southeast-2', bucketArn: 'arn:aws:s3:::copy', keyArn });
    const [config] = replication(t);
    expect(config.Rules.map((r: { Filter: { Prefix: string } }) => r.Filter.Prefix)).toEqual(['raw/', 'facts/']);
    for (const r of config.Rules) {
      expect(r).toMatchObject({
        Status: 'Enabled',
        DeleteMarkerReplication: { Status: 'Disabled' },
        SourceSelectionCriteria: { SseKmsEncryptedObjects: { Status: 'Enabled' } },
        Destination: { Bucket: 'arn:aws:s3:::copy', EncryptionConfiguration: { ReplicaKmsKeyID: keyArn } },
      });
    }
    t.hasResourceProperties('AWS::IAM::Role', { RoleName: role.slice('role/'.length) });
    expect(JSON.stringify(t.findResources('AWS::IAM::Policy'))).not.toMatch(/s3:(Replicate)?Delete|"s3:\*"/);
  }, 120_000);
});
