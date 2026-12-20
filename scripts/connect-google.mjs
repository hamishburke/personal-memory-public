// Run only in the owner's Terminal, with the public Web client ID, never a client secret.
import { CloudFormationClient, DescribeStacksCommand } from '@aws-sdk/client-cloudformation';
import { DynamoDBClient, GetItemCommand, PutItemCommand } from '@aws-sdk/client-dynamodb';
import { createInterface } from 'node:readline/promises';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
const { region = 'ap-southeast-6', stackName = 'PersonalMemory' } = JSON.parse(
  readFileSync(new URL('../deploy.config.json', import.meta.url), 'utf8'),
);
// Opens a page in the default browser on macOS, Windows or Linux. If that fails,
// prints the address instead, so the rest still runs.
function openInBrowser(url) {
  const [cmd, args] =
    process.platform === 'darwin' ? ['open', [url]]
    : process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', url]]
    : ['xdg-open', [url]];
  try {
    execFileSync(cmd, args, { stdio: 'ignore' });
  } catch {
    console.log('Open this address in your browser: ' + url);
  }
}
// Optional: the Google Cloud project to open, e.g. node scripts/connect-google.mjs my-project
const project = process.argv[2];
const who = execFileSync('aws', ['sts', 'get-caller-identity', '--query', 'Arn', '--output', 'text'], {
  encoding: 'utf8',
}).trim();
if (who.endsWith(':root')) throw Error('Sign in as an admin user, not root.');
const cfn = new CloudFormationClient({ region });
const { Stacks } = await cfn.send(new DescribeStacksCommand({ StackName: stackName }));
const values = Object.fromEntries(Stacks[0].Outputs.map((o) => [o.OutputKey, o.OutputValue]));
const origin = values.WebOrigin,
  TableName = values.WebSessionTable;
if (!origin || !TableName) throw Error('Hosted stack not deployed.');
const db = new DynamoDBClient({ region });
const Key = { pk: { S: 'config:google' } };
const read = async () =>
  (await db.send(new GetItemCommand({ TableName, Key, ConsistentRead: true }))).Item?.clientId?.S;
let id = await read();
if (!id) {
  console.log(
    'Create a Web application client called Personal memory in Google Auth Platform. Use your personal account.',
  );
  console.log('Authorised JavaScript origins (no trailing slash): ' + origin);
  console.log('Leave redirect URIs empty. Copy the public Client ID, NOT the secret.');
  openInBrowser(
    'https://console.cloud.google.com/auth/clients/create' + (project ? `?project=${encodeURIComponent(project)}` : ''),
  );
  const input = createInterface({ input: process.stdin, output: process.stdout, terminal: false });
  try {
    id = (await input.question('Public client ID: ')).trim();
  } finally {
    input.close();
  }
  if (!/^\d+-[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com$/.test(id))
    throw Error('Expected a public web client ID. Nothing changed.');
  await db.send(
    new PutItemCommand({
      TableName,
      Item: { ...Key, clientId: { S: id } },
      ConditionExpression: 'attribute_not_exists(pk)',
    }),
  );
  if ((await read()) !== id) throw Error('Configuration read-back failed');
}
const page = await fetch(origin, { redirect: 'error' });
if (!page.ok || !(await page.text()).includes('data-nonce=')) throw Error('Sign-in page is not ready.');
console.log(
  'Client ID registered. Finish sign-in with your personal Google account. Google may take a few minutes to apply the origin.',
);
openInBrowser(origin);
