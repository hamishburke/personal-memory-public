export declare const MAX_NOTE_BYTES: number;
export declare function listNotes(dir: string, opts?: { exts?: string[]; skip?: string[] }): Promise<string[]>;
export declare function pushFolder(opts: {
  url: string;
  token: string;
  dir: string;
  source?: string;
  skip?: string[];
  exts?: string[];
  dryRun?: boolean;
  stateDir?: string;
  delayMs?: number;
  log?: (line: string) => void;
}): Promise<{ sent: string[]; unchanged: number; tooBig: string[]; failed: string[]; checked: number }>;
