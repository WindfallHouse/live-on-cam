// A short memory of recent refresh runs, for the refresh timing part of diagnostics.
// Holds counts and times only: no room names, links or results.
import type { HostStats } from './providers/http.ts';
import { diffStats } from './providers/http.ts';
import type { MfcStats } from './providers/mfc/client.ts';
import type { RunTiming } from './refresh.ts';

export interface RunRecord {
  startedAt: number;
  /** Plain label, e.g. "app start, wake or ⌘R" or "scheduled". */
  kind: string;
  durationMs: number;
  stopped: boolean;
  checked: number;
  failed: number;
  /** What the run included, e.g. "quiet rooms". */
  includes: string[];
  timing: RunTiming;
  /** Requests per host during the run (other work using the same host at the same time is counted too). */
  hosts: Record<string, HostStats>;
  /** MyFreeCams' live connection during the run (its own work is not page requests), when it was used. */
  mfc?: MfcStats;
}

export const MAX_RUNS = 12;

export class RunLog {
  private runs: RunRecord[] = [];

  /** Reads the host totals now; pass the reading to `finish` when the run ends. */
  begin(read: () => Record<string, HostStats>): () => Record<string, HostStats> {
    const before = read();
    return () => diffStats(before, read());
  }

  add(run: RunRecord): void {
    this.runs.push(run);
    if (this.runs.length > MAX_RUNS) this.runs.splice(0, this.runs.length - MAX_RUNS);
  }

  /** Oldest first. */
  list(): RunRecord[] {
    return [...this.runs];
  }
}
