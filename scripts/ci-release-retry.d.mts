import type { Job } from './ci-watch-runner.mjs';
export interface Run { id: number; head_branch: string; event: string; status: string; conclusion?: string | null; created_at: string; run_attempt?: number }
export declare function readRetrySettings(env: Record<string, string | undefined>, packageJson: string): { token: string; repo: string; api: string; tag: string };
export declare function madeRelease(jobLists: Job[][]): boolean;
export declare function decide(runs: Run[], newestJobs: Job[], now: number, released: boolean): { start: true } | { start: false; why: string };
export declare function retry(deps: {
  fetch: (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => Promise<{ ok: boolean; status: number; json(): Promise<any> }>;
  now: () => number;
  log: (text: string) => void;
  summary: (text: string) => void;
  env: Record<string, string | undefined>;
  packageJson: string;
}): Promise<number>;
export declare function scheduledStall(now: number): string;
