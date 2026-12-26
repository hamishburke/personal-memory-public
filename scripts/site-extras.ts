import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { CloudFormationClient, DescribeStacksCommand } from '@aws-sdk/client-cloudformation';
import { DynamoDBClient, paginateScan } from '@aws-sdk/client-dynamodb';

export const REGION = 'ap-southeast-2';
type Count = { count: number; uniques: number };
/** GitHub only keeps two weeks of traffic, so each run adds what it sees to a local file. */
export interface GithubHistory {
  views: Record<string, Count>; clones: Record<string, Count>;
  downloads: Record<string, Record<string, number>>; stars: Record<string, number>; forks: Record<string, number>;
}
const none = (): GithubHistory => ({ views: {}, clones: {}, downloads: {}, stars: {}, forks: {} });

export function mergeGithub(history: GithubHistory, today: string, seen: {
  repo: { stargazers_count: number; forks_count: number };
  views: { views: ({ timestamp: string } & Count)[] }; clones: { clones: ({ timestamp: string } & Count)[] };
  releases: { tag_name: string; assets: { name: string; download_count: number }[] }[];
}): GithubHistory {
  const days = (rows: ({ timestamp: string } & Count)[]) => Object.fromEntries(rows.map(r => [r.timestamp.slice(0, 10), { count: r.count, uniques: r.uniques }]));
  return {
    views: { ...history.views, ...days(seen.views.views) }, clones: { ...history.clones, ...days(seen.clones.clones) },
    downloads: { ...history.downloads, [today]: Object.fromEntries(seen.releases.flatMap(r => r.assets.map(a => [`${r.tag_name}/${a.name}`, a.download_count]))) },
    stars: { ...history.stars, [today]: seen.repo.stargazers_count }, forks: { ...history.forks, [today]: seen.repo.forks_count },
  };
}

export function github(repo: string, today: string, path = '.data/github-traffic.json'): GithubHistory | null {
  const history: GithubHistory = existsSync(path) ? { ...none(), ...JSON.parse(readFileSync(path, 'utf8')) } : none();
  try {
    const get = (suffix: string) => JSON.parse(execFileSync('gh', ['api', `repos/${repo}${suffix}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
    const next = mergeGithub(history, today, { repo: get(''), views: get('/traffic/views'), clones: get('/traffic/clones'), releases: get('/releases?per_page=100') });
    writeFileSync(path, JSON.stringify(next, null, 1), { mode: 0o600 });
    return next;
  } catch { return Object.keys(history.views).length ? history : null; }
}

export interface Interested { email: string; asked: string }
export async function interestTable() {
  const { Stacks } = await new CloudFormationClient({ region: REGION }).send(new DescribeStacksCommand({ StackName: 'PersonalMemoryWebsite' }));
  return Stacks?.[0]?.Outputs?.find(o => o.OutputKey === 'InterestTable')?.OutputValue;
}
/** Everyone who asked to hear about hosted accounts, oldest first. */
export async function interested(): Promise<Interested[] | null> {
  const TableName = await interestTable();
  if (!TableName) return null;
  const rows: Interested[] = [], now = Date.now() / 1000;
  for await (const page of paginateScan({ client: new DynamoDBClient({ region: REGION }) }, { TableName })) {
    for (const item of page.Items ?? []) {
      const id = item.id?.S ?? '';
      if (id.startsWith('email#') && Number(item.expires?.N ?? Infinity) > now) rows.push({ email: id.slice(6), asked: item.asked?.S ?? '' });
    }
  }
  return rows.sort((a, b) => a.asked.localeCompare(b.asked));
}
