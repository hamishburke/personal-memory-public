// Runs once inside the owner's account when the ready-made template is
// installed or updated. It is inlined into the template, so it must stay small
// and may use only Node and the AWS SDK that the Lambda runtime provides.
//
// Release: downloads the functions from the public release, checks each against
// the SHA-256 written in the template, and stores them in the owner's bucket.
// Tokens: creates the access tokens in the owner's Parameter Store and hands
// CloudFormation only their hashes.
// Budget: creates the spending alert, which CloudFormation can't do everywhere.
const { createHash, randomBytes } = require('node:crypto');

const sha256 = (data) => createHash('sha256').update(data).digest('hex');

async function release({ Version, BaseUrl, Files }, { fetch, putCode }) {
  const keys = {};
  const checked = [];
  for (const [name, want] of Object.entries(Files)) {
    const res = await fetch(`${BaseUrl}/${name}.zip`);
    if (!res.ok) throw new Error(`Download of ${name}.zip failed: HTTP ${res.status}`);
    const body = Buffer.from(await res.arrayBuffer());
    if (sha256(body) !== want) throw new Error(`${name}.zip does not match the SHA-256 in the template. Nothing was installed.`);
    checked.push([name, `${Version}/${want}/${name}.zip`, body]);
  }
  // Store nothing until every file has passed.
  for (const [name, key, body] of checked) {
    await putCode(key, body);
    keys[name] = key;
  }
  return keys;
}

async function tokens({ Labels, Keep = {} }, { getToken, createToken }) {
  const hashes = {};
  const all = [];
  for (const entry of Object.values(Keep).join(',').split(',').filter(Boolean)) {
    // Never echo it: someone may have pasted a token here by mistake.
    if (!/^[a-z0-9][a-z0-9._-]{0,63}:[0-9a-f]{64}$/.test(entry)) throw new Error('A token to keep is not in the form label:sha256, separated by commas.');
  }
  for (const [scope, labels] of Object.entries(Labels)) {
    const entries = [];
    for (const label of labels) {
      let token = await getToken(`${scope}/${label}`);
      if (!token) {
        token = `pm_${scope}_${randomBytes(32).toString('base64url')}`;
        await createToken(`${scope}/${label}`, token);
      }
      entries.push(`${label}:${sha256(token)}`);
    }
    if (Keep[scope]) entries.push(...Keep[scope].split(',').filter(Boolean));
    hashes[scope] = entries.join(',');
    all.push(...entries.map((e) => ({ scope, label: e.split(':')[0] })));
  }
  return { ...hashes, labels: JSON.stringify(all) };
}

async function budget({ Email, Limit, Region }, on, { createBudget, deleteBudget }) {
  // A missing alert must not stop the install, so the stack's output reports it instead.
  try {
    await deleteBudget();
    if (!on || !Email || Number(Limit) === 0) return { status: 'Off' };
    const at = (NotificationType, Threshold) => ({
      Notification: { NotificationType, Threshold, ComparisonOperator: 'GREATER_THAN', ThresholdType: 'PERCENTAGE' },
      Subscribers: [{ SubscriptionType: 'EMAIL', Address: Email }],
    });
    await createBudget({
      Budget: { BudgetType: 'COST', TimeUnit: 'MONTHLY', BudgetLimit: { Amount: Limit, Unit: 'USD' }, CostFilters: { Region: [Region] } },
      NotificationsWithSubscribers: [at('ACTUAL', 80), at('ACTUAL', 100), at('FORECASTED', 100)],
    });
    return { status: `On: $${Limit} a month` };
  } catch (err) {
    return { status: `Not set up: ${err.message.slice(0, 300)}` };
  }
}

exports.run = async (event, deps) => {
  const props = event.ResourceProperties;
  if (props.Kind === 'budget') return budget(props, event.RequestType !== 'Delete', deps);
  if (event.RequestType !== 'Delete') return props.Kind === 'tokens' ? tokens(props, deps) : release(props, deps);
  if (props.Kind === 'tokens') {
    for (const [scope, labels] of Object.entries(props.Labels)) for (const label of labels) await deps.deleteToken(`${scope}/${label}`);
  }
  return {};
};

const aws = () => {
  const { S3Client, PutObjectCommand } = require('@aws-sdk/client-s3');
  const { SSMClient, GetParameterCommand, PutParameterCommand, DeleteParameterCommand } = require('@aws-sdk/client-ssm');
  const { BudgetsClient, CreateBudgetCommand, DeleteBudgetCommand } = require('@aws-sdk/client-budgets');
  const s3 = new S3Client({});
  const ssm = new SSMClient({});
  const budgets = new BudgetsClient({});
  const { ACCOUNT_ID: AccountId, BUDGET_NAME: BudgetName } = process.env;
  const Name = (id) => `${process.env.TOKEN_PATH}/${id}`;
  const missing = (err) => {
    if (err.name !== 'ParameterNotFound') throw err;
  };
  return {
    createBudget: ({ Budget, ...rest }) => budgets.send(new CreateBudgetCommand({ AccountId, Budget: { ...Budget, BudgetName }, ...rest })),
    deleteBudget: () =>
      budgets.send(new DeleteBudgetCommand({ AccountId, BudgetName })).catch((err) => {
        if (err.name !== 'NotFoundException') throw err;
      }),
    fetch,
    putCode: (Key, Body) => s3.send(new PutObjectCommand({ Bucket: process.env.CODE_BUCKET, Key, Body })),
    getToken: (id) => ssm.send(new GetParameterCommand({ Name: Name(id), WithDecryption: true })).then((r) => r.Parameter.Value, missing),
    createToken: (id, Value) => ssm.send(new PutParameterCommand({ Name: Name(id), Value, Type: 'SecureString', Overwrite: false })),
    deleteToken: (id) => ssm.send(new DeleteParameterCommand({ Name: Name(id) })).catch(missing),
  };
};

exports.handler = async (event, context) => {
  const answer = { Status: 'SUCCESS', PhysicalResourceId: event.PhysicalResourceId || event.LogicalResourceId, Data: {} };
  try {
    answer.Data = await exports.run(event, aws());
  } catch (err) {
    console.error(err.message);
    answer.Status = 'FAILED';
    answer.Reason = `${err.message} (log: ${context.logStreamName})`;
  }
  const { StackId, RequestId, LogicalResourceId } = event;
  const res = await fetch(event.ResponseURL, {
    method: 'PUT',
    headers: { 'content-type': '' },
    body: JSON.stringify({ ...answer, StackId, RequestId, LogicalResourceId }),
  });
  if (!res.ok) throw new Error(`CloudFormation refused the answer: HTTP ${res.status}`);
};
