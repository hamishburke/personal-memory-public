import { chmodSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Repo root, so paths work whatever directory a harness launches us from. */
declare const PM_PACKAGED: boolean;
export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)),
  typeof PM_PACKAGED !== 'undefined' && PM_PACKAGED ? '.' : '../..');

/**
 * deploy.config.json (git-ignored): region, time zone and token hashes.
 * Read by the CDK app, the dev server and the CLI. Holds hashes only; the
 * tokens themselves are printed once by `pm tokens new` and never stored.
 */
export interface DeployConfig {
  region: string;
  timeZone: string;
  allowRawHealth: boolean;
  mcpTokens: string[];
  ingestTokens: string[];
  /** Owner scope: the tokens that may approve facts on the review page. Never given to an agent. */
  ownerTokens: string[];
  stackName: string;
  /** Explicit Google owner allowlist. Omit to leave hosted access out of the stack. */
  webOwner?: string;
  /**
   * Optional GitHub repos shown on the dashboard. The numeric ids let the hosted
   * dashboard accept status reports from those repos' own workflows. Reports are
   * refused unless both the name and the id are set. Both repos must be private.
   */
  githubRepo?: string;
  githubRepoId?: string;
  backupRepo?: string;
  backupRepoId?: string;
  /** Where freshness alerts and alarms are emailed. Optional; SNS asks you to confirm it once. */
  alertEmail?: string;
  /** Monthly spending alert for this deployment's region, in USD (default 5). Needs alertEmail. */
  monthlyBudgetUsd?: number;
}

export const CONFIG_PATH = resolve(REPO_ROOT, process.env.PM_CONFIG ?? 'deploy.config.json');

export const DEFAULTS: DeployConfig = {
  region: 'ap-southeast-6',
  timeZone: 'Pacific/Auckland',
  allowRawHealth: false,
  mcpTokens: [],
  ingestTokens: [],
  ownerTokens: [],
  stackName: 'PersonalMemory',
};

export function loadConfig(path = CONFIG_PATH): DeployConfig {
  try {
    return { ...DEFAULTS, ...(JSON.parse(readFileSync(path, 'utf8')) as Partial<DeployConfig>) };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { ...DEFAULTS };
    throw err;
  }
}

export function saveConfig(config: DeployConfig, path = CONFIG_PATH): void {
  writeFileSync(path, JSON.stringify(config, null, 2) + '\n', { mode: 0o600 });
  chmodSync(path, 0o600); // mode above applies only when the file is created
}

export const LOCAL_DATA_DIR = resolve(REPO_ROOT, process.env.PM_DATA_DIR ?? '.data/store');