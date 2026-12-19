import { githubRepo } from './settings.ts';
const enc = encodeURIComponent;
export function aws(region: string) {
  const home = (service: string, path = 'home') =>
    `https://${region}.console.aws.amazon.com/${service}/${path}?region=${region}`;
  return {
    history: home('athena') + '#/query-editor/history',
    stack: home('cloudformation') + '#/stacks',
    lambda: (name: string) => home('lambda') + '#/functions/' + enc(name),
    object: (bucket: string, key: string) =>
      `https://s3.console.aws.amazon.com/s3/object/${bucket}?region=${region}&prefix=${enc(key)}`,
    endpoint(key: string, value: string) {
      switch (key) {
        case 'BucketName': return `https://s3.console.aws.amazon.com/s3/buckets/${value}?region=${region}`;
        case 'FactsTableName': return home('dynamodbv2') + '#table?name=' + enc(value);
        case 'AthenaWorkgroup': return home('athena') + '#/workgroups/' + enc(value);
        default: return home('apigateway', 'main');
      }
    }
  };
}
export const github = (path: string) => `https://github.com/${githubRepo}/${path}`;
