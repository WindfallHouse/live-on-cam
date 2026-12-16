export interface Job { name: string; status: string; conclusion?: string | null; created_at?: string; started_at?: string; runner_name?: string | null }
export interface Settings { token: string; api: string; repo: string; runId: string; attempt: string; ref: string; image: string; release: boolean; round: string; tryNumber: number; stall: string; stallMs: number }
export interface Deps {
  fetch: (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => Promise<{ ok: boolean; status: number; json(): Promise<any> }>;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
  log: (text: string) => void;
  summary: (text: string) => void;
  env: Record<string, string | undefined>;
}
export declare const ROTATION: string[];
export declare const ALLOWED: string[];
export declare const ROUND_SIZE: number;
export declare const ROUNDS: string[];
export declare const PAUSE_B: number;
export declare const FIXED_UTC: string[];
export declare const CHAIN_MS: number;
export declare function utcClock(ms: number): string;
export declare function nextFixed(now: number, chainStart: number): number | null;
export declare function afterRound(a: { round: string; release: boolean; now: number; chainStart: number }): { round: string; pause: number } | { stop: string };
export declare function call(deps: Pick<Deps, 'fetch'>, s: { api: string; token: string }, method: string, path: string, body?: unknown): Promise<any>;
export declare function chainStartOf(deps: Pick<Deps, 'fetch'>, s: Settings): Promise<number>;
export declare const STALL_MS: number;
export declare const POLL_MS: number;
export declare const WATCH_MS: number;
export declare const APPROVAL_MS: number;
export declare const MAC_JOBS: string[];
export declare const BUILD_JOB: string;
export declare function nextImage(image: string): string;
export declare function readSettings(env: Record<string, string | undefined>): Settings;
export declare function duration(ms: number): string;
export declare function judge(jobs: Job[], queuedSince: Map<string, number>, now: number, stallMs?: number): { action: 'restart'; job: string } | { action: 'done' | 'approval' | 'wait' };
export declare function waitLines(jobs: Job[]): string[];
export declare function permanent(status: number | undefined): boolean;
export declare function watch(deps: Deps): Promise<number>;
export declare function dropArtifacts(deps: unknown, s: unknown): Promise<number>;
export declare const STALL_CHOICES: string[];
export declare function otherStall(stall: string): string;
