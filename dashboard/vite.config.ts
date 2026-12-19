import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { resolve } from 'node:path';
import { loadConfig } from '../src/local/config.ts';
const { timeZone, githubRepo = '', backupRepo = '' } = loadConfig();
export default defineConfig({ root: resolve(import.meta.dirname, '.'), define: { PM_UI_TIME_ZONE: JSON.stringify(timeZone), PM_UI_GITHUB_REPO: JSON.stringify(githubRepo), PM_UI_BACKUP_REPO: JSON.stringify(backupRepo) }, plugins: [svelte({ preprocess: vitePreprocess() })], build: { outDir: 'dist', emptyOutDir: true } });
