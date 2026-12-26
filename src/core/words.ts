/** One word for each thing, the same on the website, the dashboard, the review page and the emails. */
export const STATES: Record<string, string> = {
  proposed: 'Waiting', active: 'Approved', superseded: 'Replaced', rejected: 'Rejected', retracted: 'Removed',
};
const look = (words: Record<string, string>, key: string) => (Object.hasOwn(words, key) ? words[key] : undefined);
export const stateWord = (status: string) => look(STATES, status) ?? status;

const APPS: Record<string, string> = {
  claude: 'Claude', 'claude-web': 'Claude', chatgpt: 'ChatGPT', 'chatgpt-web': 'ChatGPT', 'claude-code': 'Claude Code',
  desktop: 'Desktop app', 'local-stdio': 'Desktop app',
};
export const appName = (label: string) => look(APPS, label) ?? label;

/** Who a fact came from. `assertedBy` is "user", "agent:<token label>" or "adapter:<name>". */
export function from(assertedBy: string): string {
  if (assertedBy === 'user') return 'You';
  return appName(assertedBy.replace(/^(agent|adapter):/, ''));
}

const BASES: Record<string, string> = { 'user-stated': 'You said it', observed: 'It was observed', inferred: 'A guess' };
export const basisWord = (basis?: string) => look(BASES, basis ?? '') ?? 'Not given';

const SOURCES: Record<string, string> = {
  'shortcuts-push': 'Apple Health', steps: 'Steps', sleep: 'Sleep', transcripts: 'Claude Code transcripts',
  'health-connect-push': 'Health Connect',
};
export const sourceName = (name: string) => look(SOURCES, name) ?? name;
export const category = (name: string) => name.charAt(0).toUpperCase() + name.slice(1).replaceAll('-', ' ');
