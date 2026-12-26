// Set by the server, or from deploy.config.json when the UI is built (dashboard/vite.config.ts).
declare const PM_UI_TIME_ZONE: string;
declare const PM_UI_GITHUB_REPO: string;
declare const PM_UI_BACKUP_REPO: string;
type Page = { querySelector(selector: string): { getAttribute(name: string): string | null } | null };
const page = (globalThis as { document?: Page }).document; // absent in the tests
const served = page?.querySelector('meta[name="pm-time-zone"]')?.getAttribute('content');
/** A store in a folder on this computer. Nothing here is in AWS, and there's nothing to deploy. */
export const local = page?.querySelector('meta[name="pm-local"]')?.getAttribute('content') === '1';
export const timeZone = served || (typeof PM_UI_TIME_ZONE === 'undefined' ? 'Pacific/Auckland' : PM_UI_TIME_ZONE);
export const githubRepo = typeof PM_UI_GITHUB_REPO === 'undefined' ? '' : PM_UI_GITHUB_REPO;
export const backupRepo = typeof PM_UI_BACKUP_REPO === 'undefined' ? '' : PM_UI_BACKUP_REPO;
