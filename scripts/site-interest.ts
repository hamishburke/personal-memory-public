import { mkdir, writeFile } from 'node:fs/promises';
import { DeleteItemCommand, DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { interested, interestTable, REGION } from './site-extras.ts';

const args = process.argv.slice(2), at = args.indexOf('--delete');
if (at !== -1) {
  const email = args[at + 1]?.trim().toLowerCase();
  if (!email) throw Error('Say whose address to delete: npm run site:interest -- --delete someone@example.com');
  await new DynamoDBClient({ region: REGION }).send(new DeleteItemCommand({ TableName: await interestTable(), Key: { id: { S: 'email#' + email } } }));
  console.log('Deleted, if it was there. Delete any CSV you saved earlier too.');
} else {
  const rows = await interested();
  if (!rows) throw Error('The list isn’t deployed yet. See site-infra/README.md.');
  for (const { email, asked } of rows) console.log(asked.slice(0, 10) + '  ' + email);
  console.log(`${rows.length} ${rows.length === 1 ? 'person' : 'people'} interested.`);
  if (args.includes('--csv')) {
    await mkdir('.data', { recursive: true });
    // The form refuses quotes and commas. A leading =, +, - or @ would be a formula in a spreadsheet.
    const safe = (s: string) => /^[=+\-@]/.test(s) ? "'" + s : s;
    await writeFile('.data/interested.csv', ['email,asked', ...rows.map(r => safe(r.email) + ',' + r.asked)].join('\n') + '\n', { mode: 0o600 });
    console.log('Saved .data/interested.csv');
  }
}
