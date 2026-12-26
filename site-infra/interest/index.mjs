// "Tell me when hosted accounts open". Stores an email address and a date, and nothing else.
// It can add and remove addresses but has no permission to read the list. Never log an address.
import { ConditionalCheckFailedException, DynamoDBClient, DeleteItemCommand, PutItemCommand, UpdateItemCommand } from '@aws-sdk/client-dynamodb';

export const DAILY_LIMIT = 500;
const DAY = 86400;
const KEEP_DAYS = 730;

const answer = (statusCode, body) => ({
  statusCode, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }, body: JSON.stringify(body),
});

export function readEmail(value) {
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  return email.length <= 254 && /^[^\s@<>"',;:\\()[\]]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z0-9-]{2,}$/.test(email) ? email : null;
}

export function createHandler({ db, table, now = Date.now }) {
  return async (event) => {
    if (event.requestContext?.http?.method !== 'POST') return answer(405, { error: 'Use the form on the website.' });
    let input;
    try {
      const raw = event.isBase64Encoded ? Buffer.from(event.body ?? '', 'base64').toString() : event.body ?? '';
      if (raw.length > 1000) return answer(413, { error: 'Too long.' });
      input = JSON.parse(raw);
    } catch { return answer(400, { error: 'Enter an email address.' }); }
    const email = readEmail(input?.email);
    if (!email) return answer(400, { error: 'Check the email address.' });
    // People never see this field, so only a bot fills it in. Say yes and keep nothing.
    if (input.website) return answer(200, { ok: true });
    const seconds = Math.floor(now() / 1000), today = new Date(now()).toISOString().slice(0, 10);
    try {
      await db.send(new UpdateItemCommand({
        TableName: table, Key: { id: { S: 'day#' + today } },
        UpdateExpression: 'ADD requests :one SET expires = :expires', ConditionExpression: 'attribute_not_exists(requests) OR requests < :limit',
        ExpressionAttributeValues: { ':one': { N: '1' }, ':limit': { N: String(DAILY_LIMIT) }, ':expires': { N: String(seconds + 3 * DAY) } },
      }));
    } catch (error) {
      if (error instanceof ConditionalCheckFailedException) return answer(429, { error: 'Too many requests today. Try again tomorrow.' });
      console.error(JSON.stringify({ event: 'interest.failed', step: 'limit', name: error?.name }));
      return answer(500, { error: 'That didn’t work. Try again.' });
    }
    const id = { S: 'email#' + email };
    try {
      if (input.remove === true) await db.send(new DeleteItemCommand({ TableName: table, Key: { id } }));
      else {
        await db.send(new PutItemCommand({
          TableName: table, Item: { id, asked: { S: new Date(now()).toISOString() }, expires: { N: String(seconds + KEEP_DAYS * DAY) } },
          ConditionExpression: 'attribute_not_exists(id)',
        }));
      }
    } catch (error) {
      // Already on the list. The answer is the same, so the form can't be used to look someone up.
      if (!(error instanceof ConditionalCheckFailedException)) {
        console.error(JSON.stringify({ event: 'interest.failed', step: 'store', name: error?.name }));
        return answer(500, { error: 'That didn’t work. Try again.' });
      }
    }
    return answer(200, { ok: true });
  };
}

export const handler = createHandler({ db: new DynamoDBClient({}), table: process.env.TABLE });
