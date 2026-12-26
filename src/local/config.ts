import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Repo root, so paths work whatever directory a harness launches us from. */
declare const PM_PACKAGED: boolean;
export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)),
  typeof PM_PACKAGED !== 'undefined' && PM_PACKAGED ? '.' : '../..');

/**
 * deploy.config.json (git-ignored): region, time zone and token hashes.
 * Read by the CDK app, the dev server and the CLI. Holds hashes only; the
 * tokens themselves are printed once by `pm tokens new`, or written to
 * TOKENS_PATH with --save.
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
   * Other web apps that may sign in with Google, by label and exact https return
   * address, e.g. {"cursor-web": "https://www.cursor.com/agents/mcp/oauth/callback"}.
   * Claude, ChatGPT and apps on your own computer (loopback addresses) need no entry.
   */
  oauthApps?: Record<string, string>;
  /**
   * Optional GitHub repos shown on the dashboard. The numeric ids let the hosted
   * dashboard accept status reports from those repos' own workflows. Reports are
   * refused unless both the name and the id are set. Both repos must be private.
   */
  githubRepo?: string;
  githubRepoId?: string;
  backupRepo?: string;
  backupRepoId?: string;
  /**
   * A second copy of raw/ and facts/ in another AWS account (docs/runbook.md).
   * The copy's own stack prints bucketArn and keyArn once it's deployed.
   */
  secondCopy?: { account: string; region: string; bucketArn?: string; keyArn?: string };
  /** Where freshness alerts and alarms are emailed. Optional; SNS asks you to confirm it once. */
  alertEmail?: string;
  /**
   * Which daily freshness checks to run, by name (src/monitor/freshness.ts):
   * shortcuts-push, steps, sleep, transcripts, and health-connect-push. Leave it
   * out to run the first four.
   * Each assumes a source, so drop the ones you don't use, or alerts arrive daily.
   */
  freshnessChecks?: string[];
  /** Monthly spending alert for this deployment's region, in USD (default 5, 0 turns it off). Needs alertEmail. */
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
  // The hosted dashboard has no config file: the stack tells it where it is.
  const { PM_HOSTED, PM_REGION, PM_STACK, PM_TIME_ZONE } = process.env;
  if (PM_HOSTED === '1')
    return { ...DEFAULTS, region: PM_REGION ?? DEFAULTS.region, stackName: PM_STACK ?? DEFAULTS.stackName, timeZone: PM_TIME_ZONE ?? DEFAULTS.timeZone };
  try {
    return { ...DEFAULTS, ...(JSON.parse(readFileSync(path, 'utf8')) as Partial<DeployConfig>) };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { ...DEFAULTS };
    throw err;
  }
}

/** This computer's time zone, unless a config file sets one. For stores kept in a folder. */
export function localTimeZone(path = CONFIG_PATH): string {
  return existsSync(path) ? loadConfig(path).timeZone : Intl.DateTimeFormat().resolvedOptions().timeZone || DEFAULTS.timeZone;
}

export function saveConfig(config: DeployConfig, path = CONFIG_PATH): void {
  writeFileSync(path, JSON.stringify(config, null, 2) + '\n', { mode: 0o600 });
  chmodSync(path, 0o600); // mode above applies only when the file is created
}

/** The owner's own copy of the tokens, outside the repo. Keys are `<scope>:<label>`. */
export const TOKENS_PATH = join(homedir(), '.config/personal-memory/tokens.json');

/** Add one token to the owner's file. Never replaces one that's already there. */
export function saveToken(key: string, token: string, path = TOKENS_PATH): void {
  const tokens = readTokens(path);
  if (Object.hasOwn(tokens, key)) throw new Error(`${key} is already in ${path}. Use another label, or remove that entry first. Nothing changed.`);
  writeTokens({ ...tokens, [key]: token }, path);
}

function readTokens(path: string): Record<string, string> {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as Record<string, string>;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw new Error(`Couldn't read ${path}. Nothing changed.`);
  }
}

function writeTokens(tokens: Record<string, string>, path: string): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, JSON.stringify(tokens, null, 2) + '\n', { mode: 0o600 });
  chmodSync(path, 0o600);
}

/** Put a new token under `key`, keeping the one it replaces as `<key>:previous` until it's revoked. */
export function rotateSavedToken(key: string, token: string, path = TOKENS_PATH): void {
  const tokens = readTokens(path);
  if (Object.hasOwn(tokens, key)) tokens[`${key}:previous`] = tokens[key]!;
  writeTokens({ ...tokens, [key]: token }, path);
}

/** Forget saved tokens. Returns the entries that were there. */
export function forgetSavedTokens(keys: string[], path = TOKENS_PATH): string[] {
  const tokens = readTokens(path);
  const found = keys.filter((k) => Object.hasOwn(tokens, k));
  for (const k of found) delete tokens[k];
  if (found.length) writeTokens(tokens, path);
  return found;
}

export const LOCAL_DATA_DIR = resolve(REPO_ROOT, process.env.PM_DATA_DIR ?? '.data/store');