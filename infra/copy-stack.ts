import * as cdk from 'aws-cdk-lib';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as kms from 'aws-cdk-lib/aws-kms';
import * as s3 from 'aws-cdk-lib/aws-s3';
import type { Construct } from 'constructs';
import type { DeployConfig } from '../src/local/config.ts';

/** Fixed, because the copy's account has to name the role before S3 ever uses it. */
export const replicationRoleName = (config: DeployConfig, region: string) => `${config.stackName}-second-copy-${region}`;

/** Prefixes nothing can rebuild. series/ and the facts table come from these. */
export const COPIED = ['raw/', 'facts/'];

/**
 * The second copy: a bucket and key in another AWS account, which only the
 * store's replication role can write to. The store's own credentials can
 * neither read it nor delete from it. Object Lock keeps each object for a
 * year even from this account's users, unless they deliberately bypass it.
 */
export class CopyStack extends cdk.Stack {
  constructor(scope: Construct, id: string, config: DeployConfig, source: { account: string }, props?: cdk.StackProps) {
    super(scope, id, props);
    const role = `arn:${cdk.Aws.PARTITION}:iam::${source.account}:role/${replicationRoleName(config, config.region)}`;
    // Naming the role as the principal would fail until it exists, so trust the account and pin the role.
    const from = { principals: [new iam.AccountPrincipal(source.account)], conditions: { ArnEquals: { 'aws:PrincipalArn': role } } };

    const key = new kms.Key(this, 'CopyKey', {
      description: 'personal-memory: encrypts the second copy',
      enableKeyRotation: true,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });
    key.addToResourcePolicy(new iam.PolicyStatement({ ...from, actions: ['kms:Encrypt', 'kms:GenerateDataKey', 'kms:Decrypt'], resources: ['*'] }));

    const bucket = new s3.Bucket(this, 'Copy', {
      encryption: s3.BucketEncryption.KMS,
      encryptionKey: key,
      bucketKeyEnabled: true,
      versioned: true,
      objectLockDefaultRetention: s3.ObjectLockRetention.governance(cdk.Duration.days(365)),
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      objectOwnership: s3.ObjectOwnership.BUCKET_OWNER_ENFORCED,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
      lifecycleRules: [{
        id: 'raw-to-glacier-ir',
        prefix: 'raw/',
        transitions: [{ storageClass: s3.StorageClass.GLACIER_INSTANT_RETRIEVAL, transitionAfter: cdk.Duration.days(90) }],
      }],
    });
    bucket.addToResourcePolicy(new iam.PolicyStatement({ ...from, actions: ['s3:ReplicateObject'], resources: [bucket.arnForObjects('*')] }));

    new cdk.CfnOutput(this, 'CopyBucketArn', { value: bucket.bucketArn });
    new cdk.CfnOutput(this, 'CopyKeyArn', { value: key.keyArn });
    cdk.Tags.of(this).add('project', 'personal-memory');
  }
}

/** The store's side: replicate what can't be rebuilt. Deletes are never replicated. */
export function replicateTo(stack: cdk.Stack, config: DeployConfig, bucket: s3.Bucket, key: kms.Key): void {
  const copy = config.secondCopy;
  if (!copy?.bucketArn || !copy.keyArn) return;
  const role = new iam.Role(stack, 'SecondCopyRole', {
    roleName: replicationRoleName(config, config.region),
    description: 'personal-memory: S3 uses this to write the second copy',
    assumedBy: new iam.ServicePrincipal('s3.amazonaws.com'),
  });
  const allow = (actions: string[], resources: string[]) => role.addToPolicy(new iam.PolicyStatement({ actions, resources }));
  allow(['s3:GetReplicationConfiguration', 's3:ListBucket'], [bucket.bucketArn]);
  allow(['s3:GetObjectVersionForReplication', 's3:GetObjectVersionAcl', 's3:GetObjectVersionTagging'], COPIED.map((p) => bucket.arnForObjects(`${p}*`)));
  allow(['s3:ReplicateObject'], [`${copy.bucketArn}/*`]);
  allow(['kms:Decrypt'], [key.keyArn]);
  allow(['kms:Encrypt', 'kms:GenerateDataKey', 'kms:Decrypt'], [copy.keyArn]);

  const cfn = bucket.node.defaultChild as s3.CfnBucket;
  cfn.replicationConfiguration = {
    role: role.roleArn,
    rules: COPIED.map((prefix, i) => ({
      id: `second-copy-${prefix.slice(0, -1)}`,
      status: 'Enabled',
      priority: i + 1,
      filter: { prefix },
      deleteMarkerReplication: { status: 'Disabled' },
      sourceSelectionCriteria: { sseKmsEncryptedObjects: { status: 'Enabled' } },
      destination: {
        bucket: copy.bucketArn!,
        encryptionConfiguration: { replicaKmsKeyId: copy.keyArn! },
      },
    })),
  };
}
