import { fileURLToPath } from 'node:url';
import * as cdk from 'aws-cdk-lib';
import * as apigw from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as athena from 'aws-cdk-lib/aws-athena';
import * as cloudwatch from 'aws-cdk-lib/aws-cloudwatch';
import * as cwActions from 'aws-cdk-lib/aws-cloudwatch-actions';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as glue from 'aws-cdk-lib/aws-glue';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as kms from 'aws-cdk-lib/aws-kms';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as nodejs from 'aws-cdk-lib/aws-lambda-nodejs';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as s3n from 'aws-cdk-lib/aws-s3-notifications';
import * as scheduler from 'aws-cdk-lib/aws-scheduler';
import * as schedulerTargets from 'aws-cdk-lib/aws-scheduler-targets';
import * as sns from 'aws-cdk-lib/aws-sns';
import * as subs from 'aws-cdk-lib/aws-sns-subscriptions';
import type { Construct } from 'constructs';
import type { DeployConfig } from '../src/local/config.ts';
import { checksToEnv } from '../src/monitor/freshness.ts';
import { replicateTo } from './copy-stack.ts';
import { FUNCTIONS, installRelease, type FunctionName, type Release } from './release.ts';

const src = (file: string) => fileURLToPath(new URL(`../src/${file}`, import.meta.url));

/**
 * Everything in one stack: storage (S3, DynamoDB, KMS), access (HTTP API +
 * two Lambdas), and an Athena view over the Parquet series.
 *
 * Data resources are RETAIN: deleting the stack never deletes your data.
 */
export class PersonalMemoryStack extends cdk.Stack {
  constructor(scope: Construct, id: string, settings: DeployConfig, props?: cdk.StackProps, release?: Release) {
    super(scope, id, props);
    const installed = release && installRelease(this, release);
    const config = { ...settings, ...installed?.settings };

    // ---- Keys and storage -------------------------------------------------

    const key = new kms.Key(this, 'DataKey', {
      description: 'personal-memory: encrypts raw data, facts and query results',
      enableKeyRotation: true,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    /**
     * raw/      append-only inputs (never overwritten: IfNoneMatch + versioning)
     * facts/    append-only fact event log, the canonical interpreted layer
     * series/   Parquet derived from raw/, rebuildable
     */
    const bucket = new s3.Bucket(this, 'Data', {
      encryption: s3.BucketEncryption.KMS,
      encryptionKey: key,
      bucketKeyEnabled: true, // cuts KMS request charges to near zero
      versioned: true,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      objectOwnership: s3.ObjectOwnership.BUCKET_OWNER_ENFORCED,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
      lifecycleRules: [
        {
          id: 'raw-to-glacier-ir',
          prefix: 'raw/',
          transitions: [{ storageClass: s3.StorageClass.GLACIER_INSTANT_RETRIEVAL, transitionAfter: cdk.Duration.days(90) }],
        },
        {
          id: 'abort-stale-multipart',
          abortIncompleteMultipartUploadAfter: cdk.Duration.days(7),
        },
      ],
    });

    replicateTo(this, config, bucket, key);

    const facts = new dynamodb.TableV2(this, 'Facts', {
      partitionKey: { name: 'id', type: dynamodb.AttributeType.STRING },
      billing: dynamodb.Billing.onDemand(),
      // The construct can't render this key without a fixed region; a release sets it just below.
      encryption: installed ? undefined : dynamodb.TableEncryptionV2.customerManagedKey(key),
      // A view folded from facts/log/ in S3: `pm facts rebuild --aws` restores it.
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });
    if (installed) {
      const table = facts.node.defaultChild as dynamodb.CfnGlobalTable;
      table.addPropertyOverride('SSESpecification', { SSEEnabled: true, SSEType: 'KMS' });
      table.addPropertyOverride('Replicas.0.SSESpecification', { KMSMasterKeyId: key.keyArn });
    }

    // ---- Lambdas ----------------------------------------------------------

    const common: nodejs.NodejsFunctionProps = {
      depsLockFilePath: fileURLToPath(new URL('../package-lock.json', import.meta.url)),
      runtime: lambda.Runtime.NODEJS_26_X,
      architecture: lambda.Architecture.ARM_64,
      memorySize: 512,
      timeout: cdk.Duration.seconds(29), // HTTP API integrations stop at 30 s
      bundling: {
        format: nodejs.OutputFormat.ESM,
        target: 'node26',
        mainFields: ['module', 'main'],
        // Bundle the SDK too, so the deployed code is exactly the tested versions.
        externalModules: [],
        banner: "import { createRequire as __pmCreateRequire } from 'node:module'; const require = __pmCreateRequire(import.meta.url);",
        minify: true,
        sourceMap: true,
      },
      environment: {
        NODE_OPTIONS: '--enable-source-maps',
        PM_BUCKET: bucket.bucketName,
        PM_FACTS_TABLE: facts.tableName,
        PM_TIME_ZONE: config.timeZone,
      },
    };

    /** Bundled from source, or taken from the published release the installer fetched. */
    const fn = (name: FunctionName, props: nodejs.NodejsFunctionProps): lambda.Function => {
      if (!installed) return new nodejs.NodejsFunction(this, FUNCTIONS[name], { ...common, ...props });
      const { entry, bundling, depsLockFilePath, ...rest } = { ...common, ...props };
      return new lambda.Function(this, FUNCTIONS[name], { ...rest, runtime: common.runtime!, handler: 'index.handler', code: installed.code(name) });
    };

    const mcpFn = fn('mcp', {
      description: 'personal-memory MCP server (Streamable HTTP, stateless)',
      entry: src('aws/mcp-lambda.ts'),
      bundling: {
        ...common.bundling,
        define: { PM_BUNDLED_MODEL: 'true' },
        commandHooks: {
          beforeBundling: () => [],
          beforeInstall: () => [],
          afterBundling(input, output) {
            const source = input + '/node_modules/@jigyasudham/veto-model';
            return [`cp -R "${source}/model" "${output}/model"`,
              `cp "${source}/LICENSE" "${source}/LICENSE.potion-base-8M" "${output}/model/"`];
          },
        },
      },
      logGroup: new logs.LogGroup(this, 'McpLogs', { retention: logs.RetentionDays.ONE_MONTH, removalPolicy: cdk.RemovalPolicy.DESTROY }),
      environment: {
        ...common.environment,
        PM_MCP_TOKENS: config.mcpTokens.join(','),
        PM_ALLOW_RAW_HEALTH: String(config.allowRawHealth),
      },
    });

    const ingestFn = fn('ingest', {
      description: 'personal-memory ingest: Apple Health pushes, transcript and large-upload URLs, upload processing',
      entry: src('aws/ingest-lambda.ts'),
      memorySize: 1024, // large Health Auto Export payloads
      logGroup: new logs.LogGroup(this, 'IngestLogs', { retention: logs.RetentionDays.ONE_MONTH, removalPolicy: cdk.RemovalPolicy.DESTROY }),
      environment: { ...common.environment, PM_INGEST_TOKENS: config.ingestTokens.join(',') },
    });

    // Least privilege: MCP reads the derived layers only (never raw transcripts
    // or payloads) and writes only the fact log and notes.
    bucket.grantRead(mcpFn, 'series/*');
    bucket.grantRead(mcpFn, 'facts/*');
    bucket.grantPut(mcpFn, 'facts/log/*');
    bucket.grantPut(mcpFn, 'raw/notes/*');
    facts.grantReadWriteData(mcpFn);

    // Ingest writes raw and series; it never reads facts.
    bucket.grantPut(ingestFn, 'raw/apple-health/*');
    bucket.grantPut(ingestFn, 'raw/apple-health-shortcuts/*');
    bucket.grantPut(ingestFn, 'raw/health-connect/*');
    bucket.grantPut(ingestFn, 'raw/transcripts/*');
    bucket.grantPut(ingestFn, 'raw/capture/*');
    bucket.grantPut(ingestFn, 'series/*');
    // Large Shortcuts bodies arrive by presigned PUT; S3 then invokes ingest to interpret them.
    bucket.grantRead(ingestFn, 'raw/apple-health-shortcuts/*');

    bucket.addEventNotification(s3.EventType.OBJECT_CREATED, new s3n.LambdaDestination(ingestFn), {
      prefix: 'raw/apple-health-shortcuts/',
      suffix: '.upload.json',
    });

    // ---- Knowing when it breaks -------------------------------------------

    // Not encrypted with the data key: alerts carry source names and ages only, and
    // CloudWatch could publish to a KMS topic only if it were allowed to use that key.
    const alerts = new sns.Topic(this, 'AlertTopic', { displayName: 'personal-memory alerts', enforceSSL: true });
    if (config.alertEmail) alerts.addSubscription(new subs.EmailSubscription(config.alertEmail));
    if (installed) {
      for (const c of alerts.node.findAll()) if (c instanceof sns.CfnSubscription) c.cfnOptions.condition = installed.hasAlertEmail;
    }

    const freshnessFn = fn('freshness', {
      description: 'personal-memory daily freshness check: emails when a source stops sending',
      entry: src('aws/freshness-lambda.ts'),
      timeout: cdk.Duration.seconds(60),
      logGroup: new logs.LogGroup(this, 'FreshnessLogs', { retention: logs.RetentionDays.ONE_MONTH, removalPolicy: cdk.RemovalPolicy.DESTROY }),
      // PM_REVIEW_URL, the link in the email, is added once the review surface is known (below).
      environment: {
        ...common.environment,
        PM_ALERT_TOPIC: alerts.topicArn,
        // Only set when the owner chose: unset runs every check, as before.
        ...(config.freshnessChecks ? { PM_FRESHNESS_CHECKS: checksToEnv(config.freshnessChecks) } : {}),
      },
    });
    // Reads series rows and lists key names (raw objects are dated by their ULID); never reads raw bodies.
    // It also counts pending proposals so the owner learns there is something to review.
    bucket.grantRead(freshnessFn, 'series/*');
    facts.grantReadData(freshnessFn);
    alerts.grantPublish(freshnessFn);

    new scheduler.Schedule(this, 'FreshnessSchedule', {
      description: 'Daily at noon, after the 07:00 Shortcut',
      schedule: scheduler.ScheduleExpression.cron({ minute: '0', hour: '12', timeZone: cdk.TimeZone.of(config.timeZone) }),
      target: new schedulerTargets.LambdaInvoke(freshnessFn, { retryAttempts: 2 }),
    });

    const alarmTo = (alarm: cloudwatch.Alarm) => alarm.addAlarmAction(new cwActions.SnsAction(alerts));
    const errorsAlarm = (id: string, fn: lambda.IFunction) =>
      alarmTo(
        fn.metricErrors({ period: cdk.Duration.hours(1), statistic: 'Sum' }).createAlarm(this, `${id}ErrorsAlarm`, {
          alarmDescription: `personal-memory: the ${id} Lambda threw. Check its log group.`,
          threshold: 1,
          evaluationPeriods: 1,
          comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
          treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
        }),
      );
    for (const [id, fn] of [['Mcp', mcpFn], ['Ingest', ingestFn], ['Freshness', freshnessFn]] as const) errorsAlarm(id, fn);
    alarmTo(
      freshnessFn.metricInvocations({ period: cdk.Duration.days(1), statistic: 'Sum' }).createAlarm(this, 'FreshnessNotRunAlarm', {
        alarmDescription: 'personal-memory: the daily freshness check has not run for two days, so silence means nothing.',
        threshold: 1,
        evaluationPeriods: 2,
        comparisonOperator: cloudwatch.ComparisonOperator.LESS_THAN_THRESHOLD,
        treatMissingData: cloudwatch.TreatMissingData.BREACHING,
      }),
    );

    // ---- HTTP API ---------------------------------------------------------

    const api = new apigw.HttpApi(this, 'Api', {
      description: 'personal-memory',
      createDefaultStage: false,
    });
    const stage = new apigw.HttpStage(this, 'DefaultStage', {
      httpApi: api,
      stageName: '$default',
      autoDeploy: true,
      // A personal API: these caps bound the bill if a token ever leaks.
      throttle: { rateLimit: 10, burstLimit: 20 },
    });

    const apiMetric = (metricName: '4xx' | '5xx', period: cdk.Duration) =>
      new cloudwatch.Metric({ namespace: 'AWS/ApiGateway', metricName, dimensionsMap: { ApiId: api.apiId }, statistic: 'Sum', period });
    alarmTo(
      apiMetric('5xx', cdk.Duration.minutes(5)).createAlarm(this, 'Api5xxAlarm', {
        alarmDescription: 'personal-memory: the API returned 5 or more server errors in 5 minutes.',
        threshold: 5,
        evaluationPeriods: 1,
        comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
        treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      }),
    );
    alarmTo(
      apiMetric('4xx', cdk.Duration.hours(1)).createAlarm(this, 'Api4xxFloodAlarm', {
        alarmDescription: 'personal-memory: 200+ client errors in an hour. Usually someone probing the URL or a leaked or revoked token in use.',
        threshold: 200,
        evaluationPeriods: 1,
        comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
        treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      }),
    );

    const mcpIntegration = new HttpLambdaIntegration('McpIntegration', mcpFn);
    api.addRoutes({
      path: '/mcp',
      methods: [apigw.HttpMethod.POST, apigw.HttpMethod.GET, apigw.HttpMethod.DELETE],
      integration: mcpIntegration,
    });
    const ingestIntegration = new HttpLambdaIntegration('IngestIntegration', ingestFn);
    // Each has its own limit, so a flood on /mcp can't use up the morning's health push, or the reverse.
    const cfnStage = stage.node.defaultChild as apigw.CfnStage;
    const routeSettings: Record<string, { ThrottlingRateLimit: number; ThrottlingBurstLimit: number }> = {};
    for (const path of ['/ingest/apple-health', '/ingest/health-connect', '/ingest/shortcuts', '/ingest/shortcuts/upload', '/ingest/transcripts', '/ingest/capture']) {
      const routes = api.addRoutes({ path, methods: [apigw.HttpMethod.POST], integration: ingestIntegration });
      routeSettings[`POST ${path}`] = { ThrottlingRateLimit: 2, ThrottlingBurstLimit: 10 };
      for (const r of routes) cfnStage.addResourceDependency(r.node.defaultChild as apigw.CfnRoute); // a stage can't set limits for a route that doesn't exist
    }
    cfnStage.routeSettings = routeSettings;

    // ---- Athena over the Parquet series ----------------------------------

    const results = new s3.Bucket(this, 'AthenaResults', {
      encryption: s3.BucketEncryption.KMS,
      encryptionKey: key,
      bucketKeyEnabled: true,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      objectOwnership: s3.ObjectOwnership.BUCKET_OWNER_ENFORCED,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
      lifecycleRules: [{ id: 'expire-results', expiration: cdk.Duration.days(7) }],
    });

    const workgroup = new athena.CfnWorkGroup(this, 'Workgroup', {
      name: 'personal-memory',
      state: 'ENABLED',
      workGroupConfiguration: {
        enforceWorkGroupConfiguration: true,
        bytesScannedCutoffPerQuery: 1024 * 1024 * 1024, // 1 GB: about half a US cent at most per query
        resultConfiguration: {
          outputLocation: `s3://${results.bucketName}/`,
          encryptionConfiguration: { encryptionOption: 'SSE_KMS', kmsKey: key.keyArn },
        },
      },
    });

    const db = new glue.CfnDatabase(this, 'GlueDatabase', {
      catalogId: this.account,
      databaseInput: { name: 'personal_memory', description: 'Views over personal-memory series' },
    });

    const parquetTable = (id: string, name: string, prefix: string, columns: glue.CfnTable.ColumnProperty[]) => {
      const location = `s3://${bucket.bucketName}/${prefix}/`;
      const table = new glue.CfnTable(this, id, {
        catalogId: this.account,
        databaseName: 'personal_memory',
        tableInput: {
          name,
          tableType: 'EXTERNAL_TABLE',
          description: 'Overlapping pushes repeat rows: dedupe metrics on (metric, ts_ms) and workouts on workout_id, newest ingest_id wins.',
          parameters: {
            classification: 'parquet',
            'projection.enabled': 'true',
            'projection.day.type': 'date',
            'projection.day.format': 'yyyy-MM-dd',
            'projection.day.range': '2010-01-01,NOW',
            'projection.day.interval': '1',
            'projection.day.interval.unit': 'DAYS',
            'storage.location.template': `${location}day=` + '${day}/',
          },
          partitionKeys: [{ name: 'day', type: 'string' }],
          storageDescriptor: {
            location,
            columns,
            inputFormat: 'org.apache.hadoop.hive.ql.io.parquet.MapredParquetInputFormat',
            outputFormat: 'org.apache.hadoop.hive.ql.io.parquet.MapredParquetOutputFormat',
            serdeInfo: { serializationLibrary: 'org.apache.hadoop.hive.ql.io.parquet.serde.ParquetHiveSerDe' },
          },
        },
      });
      table.node.addDependency(db);
      return table;
    };

    parquetTable('MetricsTable', 'health_metrics', 'series/apple-health/metrics', [
      { name: 'metric', type: 'string' },
      { name: 'units', type: 'string' },
      { name: 'ts_ms', type: 'bigint' },
      { name: 'qty', type: 'double' },
      { name: 'fields', type: 'string' },
      { name: 'source', type: 'string' },
      { name: 'ingest_id', type: 'string' },
      { name: 'normaliser', type: 'string' },
    ]);
    parquetTable('WorkoutsTable', 'health_workouts', 'series/apple-health/workouts', [
      { name: 'workout_id', type: 'string' },
      { name: 'name', type: 'string' },
      { name: 'start_ms', type: 'bigint' },
      { name: 'end_ms', type: 'bigint' },
      { name: 'duration_s', type: 'double' },
      { name: 'active_energy_kcal', type: 'double' },
      { name: 'distance_km', type: 'double' },
      { name: 'avg_heart_rate', type: 'double' },
      { name: 'source', type: 'string' },
      { name: 'fields', type: 'string' },
      { name: 'ingest_id', type: 'string' },
      { name: 'normaliser', type: 'string' },
    ]);

    if (!config.mcpTokens.length || !config.ingestTokens.length) {
      cdk.Annotations.of(this).addWarningV2(
        'personal-memory:no-tokens',
        'deploy.config.json has no MCP or ingest tokens: every request will get 401. Run `npm run pm -- tokens new <label> --scope mcp|ingest`.',
      );
    }
    if (!config.webOwner && !config.ownerTokens.length) {
      cdk.Annotations.of(this).addWarningV2(
        'personal-memory:no-owner-tokens',
        'deploy.config.json has no owner tokens: the review page will return 401 for everyone. Run `npm run pm -- tokens new phone --scope owner`.',
      );
    }

    // ---- Outputs ----------------------------------------------------------

    const out = (id: string, value: string) => new cdk.CfnOutput(this, id, { value });
    let dashboardUrl: string | undefined;
    if (config.webOwner) {
      const before = new Set(this.node.findAll());
      const ifHosted = (value: string) => installed ? cdk.Fn.conditionIf(installed.hasGoogle.logicalId, value, cdk.Aws.NO_VALUE).toString() : value;
      const mcpPolicy = installed && new iam.Policy(this,'HostedReviewPolicy',{roles:[mcpFn.role!]});
      // Only the proxy has a public integration. Its role can never read the archive.
      const site = new apigw.HttpApi(this,'WebApi',{createDefaultStage:false,description:'Personal memory Google login and hosted MCP'});
      new apigw.HttpStage(this,'WebStage',{httpApi:site,stageName:'$default',autoDeploy:true,throttle:{rateLimit:8,burstLimit:24}});
      const sessions = new dynamodb.TableV2(this,'WebSessions',{
        partitionKey:{name:'pk',type:dynamodb.AttributeType.STRING}, billing:dynamodb.Billing.onDemand(),
        timeToLiveAttribute:'exp',removalPolicy:cdk.RemovalPolicy.RETAIN,
      });
      // Hosted MCP can create review requests and check grants. Only the owner
      // gateway may issue grants. Neither prefix includes login/session credentials.
      mcpFn.addEnvironment('PM_REVIEW_TABLE',ifHosted(sessions.tableName));
      mcpFn.addEnvironment('PM_REVIEW_ORIGIN',ifHosted(site.apiEndpoint));
      for (const [action,prefix] of [['PutItem','review-request:*'],['GetItem','review-grant:*']] as const) {
        const rule = new iam.PolicyStatement({
          actions:['dynamodb:'+action],resources:[sessions.tableArn],conditions:{
            'ForAllValues:StringLike':{'dynamodb:LeadingKeys':[prefix]},
            Null:{'dynamodb:LeadingKeys':'false'},
          },
        });
        if (mcpPolicy) mcpPolicy.addStatements(rule);
        else mcpFn.addToRolePolicy(rule);
      }
      const labels=['mcpTokens','ingestTokens','ownerTokens'].flatMap(k=>
        config[k as 'mcpTokens'|'ingestTokens'|'ownerTokens'].map(s=>({scope:k.replace('Tokens',''),label:s.split(':')[0]})));
      const ui=fn('dashboard',{
        entry:src('../dashboard/server.ts'), memorySize:1024,
        logGroup:new logs.LogGroup(this,'DashboardLogs',{retention:logs.RetentionDays.ONE_MONTH}),
        environment:{PM_HOSTED:'1',PM_REGION:config.region, PM_STACK:config.stackName, PM_LABELS:installed?.labels??JSON.stringify(labels), PM_TIME_ZONE:config.timeZone},
        bundling:{...common.bundling,define:{PM_PACKAGED:'true'},sourceMap:false,
          commandHooks:{beforeBundling:()=>[],beforeInstall:()=>[],afterBundling:(_input,output)=>[`node scripts/package-web.mjs "${output}"`]}},
      });
      const grant=(actions:string[],resources:string[])=>ui.addToRolePolicy(new iam.PolicyStatement({actions,resources}));
      bucket.grantRead(ui,'series/*');
      bucket.grantRead(ui,'facts/*');
      bucket.grantPut(ui,'facts/log/*');
      facts.grantReadWriteData(ui);
      results.grantRead(ui); results.grantPut(ui);
      grant(['s3:ListBucket','s3:GetBucketLocation'],[bucket.bucketArn,results.bucketArn]);
      grant(['cloudformation:DescribeStacks'],[this.stackId]);
      grant(['cloudwatch:GetMetricStatistics','lambda:ListFunctions'],['*']);
      grant(['lambda:GetFunctionConfiguration'],[this.formatArn({service:'lambda',resource:'function',resourceName:`${config.stackName}-*`,arnFormat:cdk.ArnFormat.COLON_RESOURCE_NAME})]);
      grant(['athena:StartQueryExecution','athena:GetQueryExecution','athena:GetQueryResults','athena:GetWorkGroup'],
        [this.formatArn({service:'athena',resource:'workgroup',resourceName:workgroup.name})]);
      grant(['glue:GetDatabase','glue:GetTable','glue:GetTables','glue:GetPartition','glue:GetPartitions','glue:BatchGetPartition'],
        ['catalog','database/personal_memory','table/personal_memory/*'].map(resource=>this.formatArn({service:'glue',resource})));
      const gate = fn('google',{
        entry:src('aws/access-lambda.ts'),
        logGroup:new logs.LogGroup(this,'GoogleProxyLogs',{retention:logs.RetentionDays.ONE_MONTH}),
        environment:{ PM_ORIGIN:site.apiEndpoint,PM_SESSIONS:sessions.tableName,PM_OWNER:config.webOwner,
          PM_UI_FN:ui.functionName,PM_MCP_FN:mcpFn.functionName,
          ...(installed?{PM_GOOGLE_CLIENT_ID:installed.googleClientId}:{}),
          ...(config.oauthApps&&Object.keys(config.oauthApps).length?{PM_OAUTH_APPS:JSON.stringify(config.oauthApps)}:{}),
          ...(config.githubRepo&&config.githubRepoId?{PM_GITHUB_REPO:config.githubRepo,PM_GITHUB_REPO_ID:config.githubRepoId}:{}),
          ...(config.backupRepo&&config.backupRepoId?{PM_BACKUP_REPO:config.backupRepo,PM_BACKUP_REPO_ID:config.backupRepoId}:{}) },
      });
      gate.addToRolePolicy(new iam.PolicyStatement({actions:['dynamodb:GetItem','dynamodb:PutItem','dynamodb:DeleteItem'],resources:[sessions.tableArn]}));
      gate.addToRolePolicy(new iam.PolicyStatement({effect:iam.Effect.DENY,actions:['dynamodb:PutItem','dynamodb:DeleteItem'],resources:[sessions.tableArn],
        conditions:{'ForAnyValue:StringLike':{'dynamodb:LeadingKeys':['config:*']}}}));
      ui.grantInvoke(gate); mcpFn.grantInvoke(gate);
      const integration=new HttpLambdaIntegration('WebLogin',gate);
      for(const path of ['/','/{proxy+}']) site.addRoutes({path,methods:[apigw.HttpMethod.ANY],integration});
      // Owners review proposals on the dashboard: Overview → Review queue.
      dashboardUrl=`${site.apiEndpoint}/#overview`;
      out('WebOrigin',site.apiEndpoint);
      out('HostedMcpUrl',`${site.apiEndpoint}/mcp`);
      out('WebSessionTable',sessions.tableName);
      // The ready-made template leaves all of this out unless an owner address is given.
      for (const c of installed ? this.node.findAll() : []) {
        if (before.has(c)) continue;
        if (c instanceof cdk.CfnResource) c.cfnOptions.condition = installed!.hasGoogle;
        if (c instanceof cdk.CfnOutput) c.condition = installed!.hasGoogle;
      }
    }
    // ---- Owner review ------------------------------------------------------

    /**
     * Where the owner approves proposals. With Google sign-in that is the
     * dashboard, and nothing else is deployed for it. Without it, a small
     * token-login page on its own API, with its own tight throttle, is the
     * only way a fact becomes active. The ready-made template carries both,
     * each behind its condition, because Google is a parameter there.
     */
    let reviewPageUrl: string | undefined;
    if (!dashboardUrl || installed) {
      const before = new Set(this.node.findAll());
      const reviewApi = new apigw.HttpApi(this, 'ReviewApi', {
        description: 'personal-memory owner review',
        createDefaultStage: false,
      });
      new apigw.HttpStage(this, 'ReviewStage', {
        httpApi: reviewApi,
        stageName: '$default',
        autoDeploy: true,
        // Reading a list of proposals does not need ten requests a second, and a
        // tight throttle bounds what an unauthenticated flood can cost.
        throttle: { rateLimit: 1, burstLimit: 3 },
      });
      // Reachable only with a token from the owner scope, which no agent is given.
      // Its grants are deliberately narrower than the MCP function's.
      const reviewFn = fn('review', {
        description: 'personal-memory owner review page: approve or reject proposed facts',
        entry: src('aws/review-lambda.ts'),
        logGroup: new logs.LogGroup(this, 'ReviewLogs', { retention: logs.RetentionDays.ONE_MONTH, removalPolicy: cdk.RemovalPolicy.DESTROY }),
        environment: { ...common.environment, PM_OWNER_TOKENS: config.ownerTokens.join(',') },
      });
      // The fact log and nothing else: no health series, no raw objects, no notes, no alerts, no delete.
      bucket.grantRead(reviewFn, 'facts/*');
      bucket.grantPut(reviewFn, 'facts/log/*');
      facts.grantReadWriteData(reviewFn);
      errorsAlarm('Review', reviewFn);
      // Both a root route and a proxy route: /{proxy+} does not match the root on its own.
      const reviewIntegration = new HttpLambdaIntegration('ReviewIntegration', reviewFn);
      reviewApi.addRoutes({ path: '/', methods: [apigw.HttpMethod.ANY], integration: reviewIntegration });
      reviewApi.addRoutes({ path: '/{proxy+}', methods: [apigw.HttpMethod.ANY], integration: reviewIntegration });
      reviewPageUrl = reviewApi.apiEndpoint;
      if (installed) {
        const noGoogle = new cdk.CfnCondition(this, 'NoGoogle', { expression: cdk.Fn.conditionNot(installed.hasGoogle) });
        for (const c of this.node.findAll()) if (!before.has(c) && c instanceof cdk.CfnResource) c.cfnOptions.condition = noGoogle;
      }
    }
    const reviewUrl = installed
      ? cdk.Fn.conditionIf(installed.hasGoogle.logicalId, dashboardUrl!, reviewPageUrl!).toString()
      : dashboardUrl ?? reviewPageUrl!;
    // The daily freshness email links here when proposals are waiting.
    freshnessFn.addEnvironment('PM_REVIEW_URL', reviewUrl);

    out('ApiUrl', api.apiEndpoint);
    out('McpUrl', `${api.apiEndpoint}/mcp`);
    out('ReviewUrl', reviewUrl);
    out('HealthIngestUrl', `${api.apiEndpoint}/ingest/apple-health`);
    out('HealthConnectUrl', `${api.apiEndpoint}/ingest/health-connect`);
    out('ShortcutsIngestUrl', `${api.apiEndpoint}/ingest/shortcuts`);
    out('ShortcutsUploadUrl', `${api.apiEndpoint}/ingest/shortcuts/upload`);
    out('CaptureUrl', `${api.apiEndpoint}/ingest/capture`);
    out('BucketName', bucket.bucketName);
    out('FactsTableName', facts.tableName);
    out('AthenaWorkgroup', workgroup.name);
    out('GlueDatabaseName', 'personal_memory');
    out('AlertTopicArn', alerts.topicArn);
    out('FreshnessFunctionName', freshnessFn.functionName);
    if (installed) {
      out('Version', release!.version);
      out('TokenPath', installed.tokenPath);
      out('SpendingAlert', installed.spendingAlert);
    }

    cdk.Tags.of(this).add('project', 'personal-memory');
  }
}
