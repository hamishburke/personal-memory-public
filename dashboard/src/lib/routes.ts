export const tabs = ['Home', 'Facts', 'Health', 'Connections', 'System'] as const;
export type Tab = typeof tabs[number];
// Emails and bookmarks use these, so none ever changes. Retired ones open the page that took them in.
export const routes: Record<Tab, string> = { Home: 'overview', Facts: 'facts', Health: 'health', Connections: 'connections', System: 'system' };
const MOVED: Record<string, { tab: Tab; section: string }> = {
  lambda: { tab: 'System', section: 'functions' }, security: { tab: 'System', section: 'security' },
  storage: { tab: 'System', section: 'files' }, query: { tab: 'Health', section: 'ask' },
};
export function resolve(hash: string): { tab: Tab; section?: string } {
  const name = hash.replace(/^#/, '');
  if (Object.hasOwn(MOVED, name)) return MOVED[name]!;
  return { tab: tabs.find(t => routes[t] === name) ?? 'Home' };
}
