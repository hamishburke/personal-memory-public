import type { DeployConfig } from '../local/config.ts';

/** The install file's parameters for an existing store, and what it can't carry over. */
export function movePlan(config: DeployConfig): { parameters: Record<string, string>; warnings: string[] } {
  const warnings: string[] = [];
  if (config.allowRawHealth) warnings.push('allowRawHealth is on here. The install file always has it off, so single health readings would stop being available to agents.');
  if (config.githubRepo || config.backupRepo) warnings.push('The dashboard’s GitHub reports would stop. The install file has no setting for them.');
  return {
    parameters: {
      TimeZone: config.timeZone,
      AlertEmail: '',
      MonthlyBudgetUsd: '0',
      GoogleEmail: config.webOwner ?? '',
      GoogleClientId: '',
      KeepMcpTokens: config.mcpTokens.join(','),
      KeepIngestTokens: config.ingestTokens.join(','),
      KeepOwnerTokens: config.ownerTokens.join(','),
    },
    warnings,
  };
}
