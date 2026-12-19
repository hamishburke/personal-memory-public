export declare function pushTranscript(opts: {
  url: string;
  token: string;
  harness: string;
  sessionId: string;
  file: string;
  cwd?: string;
  reason?: string;
  timeoutMs?: number;
}): Promise<{ key: string; bytes: number }>;
export declare function loadHookConfig(): Promise<{ url: string; token: string; skip: string[]; only: string[] }>;
export declare function uploadDecision(
  cwd: string | undefined,
  cfg: { skip?: string[]; only?: string[] },
): { upload: boolean; why?: string };
export interface PendingSession {
  harness: string;
  sessionId: string;
  file: string;
  cwd?: string;
  reason?: string;
}
export declare function runUploads(
  cfg: { url: string; token: string; skip?: string[]; only?: string[] },
  opts?: { session?: PendingSession; queuePath?: string; budgetMs?: number; now?: () => number },
): Promise<{
  results: { sessionId: string; outcome: 'stored' | 'skipped' | 'failed' | 'dropped'; detail?: string }[];
  pending: number;
}>;
