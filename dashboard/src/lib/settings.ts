// Set from deploy.config.json when the UI is built (dashboard/vite.config.ts).
declare const PM_UI_TIME_ZONE: string;
declare const PM_UI_GITHUB_REPO: string;
declare const PM_UI_BACKUP_REPO: string;
export const timeZone = typeof PM_UI_TIME_ZONE === 'undefined' ? 'Pacific/Auckland' : PM_UI_TIME_ZONE;
export const githubRepo = typeof PM_UI_GITHUB_REPO === 'undefined' ? '' : PM_UI_GITHUB_REPO;
export const backupRepo = typeof PM_UI_BACKUP_REPO === 'undefined' ? '' : PM_UI_BACKUP_REPO;
