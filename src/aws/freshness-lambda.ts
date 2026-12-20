import { PublishCommand, SNSClient } from '@aws-sdk/client-sns';
import { checkFreshness, checksFromEnv, formatReport } from '../monitor/freshness.ts';
import { awsDeps } from './env.ts';

const env = awsDeps();
const sns = new SNSClient({ region: env.region });

/**
 * Daily, from EventBridge Scheduler. Emails only when something is stale;
 * invoke with {"notify": "always"} to test the email path. Throws on failure
 * so the Errors alarm fires: a broken checker must not look like "all fresh".
 */
export async function handler(event: { notify?: 'always' } = {}) {
  const report = await checkFreshness(
    { blobs: env.blobs, series: env.series, facts: env.facts() },
    { timeZone: env.timeZone, reviewUrl: process.env.PM_REVIEW_URL, checks: checksFromEnv(process.env.PM_FRESHNESS_CHECKS) },
  );
  // Counts and ages only, never health values.
  console.log(JSON.stringify({ stale: report.stale, pendingProposals: report.pendingProposals, ages: Object.fromEntries(report.results.map((r) => [r.name, r.ageHours])) }));
  const topic = process.env.PM_ALERT_TOPIC;
  // A pending proposal is worth an email of its own: it is the only way the
  // owner learns there is something waiting without opening the laptop.
  const notify = Boolean(topic) && (report.stale.length > 0 || report.pendingProposals > 0 || event?.notify === 'always');
  if (notify) {
    const { subject, body } = formatReport(report);
    await sns.send(new PublishCommand({ TopicArn: topic, Subject: subject, Message: body }));
  }
  return { stale: report.stale, pendingProposals: report.pendingProposals, notified: notify };
}
