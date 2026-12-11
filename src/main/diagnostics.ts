// The diagnostics file: enough to see what went wrong, with no room names, links or personal paths.
import { APP_DISPLAY_NAME } from '../shared/appname.ts';
import { HEALTH_LABEL } from '../shared/messages.ts';
import type { ProviderHealth, ProviderId, RoomStatus, Settings } from '../shared/types.ts';
import type { LogEntry } from './health.ts';
import { redact } from './health.ts';
import type { RunRecord } from './runlog.ts';

export interface DiagnosticsInput {
  generatedAt: number;
  /** Saved provider keys, blanked out of every line. */
  secrets?: string[];
  /** Folders replaced by a label in every line, e.g. { '<data folder>': '/Volumes/Drive/LiveOnCam' }. */
  paths?: Record<string, string>;
  app: { version: string; electron: string; node: string; os: string; arch: string; installed: boolean };
  settings: Settings;
  alerts: { muted: boolean; bellsOn: number };
  rooms: Array<{ id: number; username: string; provider: ProviderId; status: RoomStatus; checkFailed: boolean; lastError: string | null }>;
  health: ProviderHealth[];
  checks: Partial<Record<ProviderId, { checks: number; failures: number }>>;
  /** Current gap between requests per host, in ms (grows after a rate limit). */
  gaps: Record<string, number>;
  log: LogEntry[];
  /** Recent refresh runs, oldest first. */
  runs?: RunRecord[];
}

/** 850 -> "850 ms", 4200 -> "4.2 s", 125000 -> "2 m 5 s". */
export function fmtMs(ms: number): string {
  const n = Math.max(0, Math.round(ms));
  if (n < 1000) return `${n} ms`;
  if (n < 60_000) return `${(n / 1000).toFixed(1)} s`;
  const s = Math.round(n / 1000);
  return `${Math.floor(s / 60)} m ${s % 60} s`;
}

function perRoom(ms: number, rooms: number): string {
  return rooms > 0 ? `${fmtMs(ms / rooms)} per cam` : 'no cams';
}

function runLines(runs: RunRecord[]): string[] {
  const lines: string[] = [`== Refresh timing (${runs.length} recent runs, newest first)`];
  if (runs.length === 0) lines.push('No refresh has finished yet in this session.');
  for (const run of [...runs].reverse()) {
    const rooms = run.checked + run.failed;
    lines.push(`${stamp(run.startedAt)} ${run.kind}${run.stopped ? ' (stopped early)' : ''}: ${fmtMs(run.durationMs)}, ${rooms} cams (${run.failed} failed), ${perRoom(run.durationMs, rooms)}${run.includes.length ? `, includes ${run.includes.join(', ')}` : ''}`);
    if (run.timing.phases.length) lines.push(`  batches: ${run.timing.phases.map((p) => `${p.phase} ${p.rooms} in ${fmtMs(p.ms)}`).join('; ')}`);
    for (const [site, t] of Object.entries(run.timing.sites).sort()) {
      lines.push(`  ${site}: ${t.rooms} cams (${t.failed} failed) in ${fmtMs(t.ms)}, ${perRoom(t.ms, t.rooms)}`);
    }
    if (run.mfc && (run.mfc.lookups > 0 || run.mfc.connects > 0 || run.mfc.connectFailures > 0)) {
      const m = run.mfc;
      lines.push(`  myfreecams connection: ${m.connects} connects (${fmtMs(m.connectMs)}, server list ${fmtMs(m.listMs)}), ${m.connectFailures} failed; ${m.lookups} lookups, ${fmtMs(m.lookupMs)} waiting for answers${m.lookups > 0 ? ` (average ${fmtMs(m.lookupMs / m.lookups)}, slowest ${fmtMs(m.slowestLookupMs)})` : ''}, ${m.timeouts} timed out`);
    }
    for (const [host, h] of Object.entries(run.hosts).sort()) {
      const avg = h.requests > 0 ? `, answer avg ${fmtMs(h.answerMs / h.requests)}, slowest ${fmtMs(h.slowestMs)}` : '';
      lines.push(`  ${host}: ${h.requests} requests, waited ${fmtMs(h.waitMs)} for the gap, ${fmtMs(h.answerMs)} for answers${avg}; 429: ${h.rateLimited}, web pages instead of data: ${h.challenges}, failed: ${h.failures}, not sent (paused): ${h.skipped}${h.pageReads > 0 ? `; ${h.pageReads} pages downloaded in ${fmtMs(h.pageMs)} (average ${fmtMs(h.pageMs / h.pageReads)})` : ''}`);
    }
  }
  lines.push('');
  return lines;
}

function stamp(ts: number): string {
  return new Date(ts).toISOString().replace('T', ' ').slice(0, 19) + 'Z';
}

export function buildDiagnostics(d: DiagnosticsInput): string {
  // Known folders first (longest first, so a folder inside another keeps its own label), then the general rules.
  const folders = Object.entries(d.paths ?? {}).filter(([, p]) => p.length > 1).sort((a, b) => b[1].length - a[1].length);
  const r = (text: string) => redact(folders.reduce((t, [label, p]) => t.split(p).join(label), text), d.rooms, d.secrets ?? []);
  const lines: string[] = [];
  lines.push(`${APP_DISPLAY_NAME} diagnostics`, `Made ${stamp(d.generatedAt)}. Cam names, links and folder paths are removed.`, '');
  lines.push('== App');
  lines.push(`Version ${d.app.version} (${d.app.installed ? 'installed app' : 'run from the project folder'})`);
  lines.push(`Electron ${d.app.electron}, Node ${d.app.node}, ${d.app.os}, ${d.app.arch}`, '');

  lines.push('== Settings');
  for (const [k, v] of Object.entries(d.settings)) lines.push(`${k}: ${v}`);
  lines.push(`alerts muted: ${d.alerts.muted ? 'yes' : 'no'}, bells on: ${d.alerts.bellsOn}`, '');

  lines.push('== Cams by site and status');
  const bySite = new Map<ProviderId, Map<RoomStatus, number>>();
  for (const room of d.rooms) {
    const m = bySite.get(room.provider) ?? new Map<RoomStatus, number>();
    m.set(room.status, (m.get(room.status) ?? 0) + 1);
    bySite.set(room.provider, m);
  }
  for (const [site, m] of [...bySite.entries()].sort()) {
    lines.push(`${site}: ${[...m.entries()].map(([s, n]) => `${s} ${n}`).join(', ')}`);
  }
  const failed = d.rooms.filter((x) => x.checkFailed);
  lines.push(`last check failed: ${failed.length}`);
  for (const x of failed.slice(0, 50)) lines.push(`  cam-${x.id} (${x.provider}): ${r(x.lastError ?? '')}`);
  lines.push('');

  lines.push('== Sites');
  for (const h of d.health) {
    const c = d.checks[h.provider];
    lines.push(`${h.provider}: ${HEALTH_LABEL[h.state]}, ${h.rooms} cams, ${r(h.detail)}${c ? `, ${c.checks} checks this session, ${c.failures} failed` : ''}`);
  }
  const gaps = Object.entries(d.gaps);
  if (gaps.length) lines.push(`request gaps: ${gaps.map(([host, ms]) => `${host} ${ms} ms`).join(', ')}`);
  lines.push('');

  lines.push(...runLines(d.runs ?? []));

  lines.push(`== Recent events (${d.log.length}, oldest first)`);
  for (const e of d.log) {
    lines.push(`${stamp(e.at)} ${e.level.padEnd(5)} ${e.provider ?? '-'}${e.roomId !== undefined ? ` cam-${e.roomId}` : ''}: ${r(e.message)}`);
  }
  return lines.join('\n') + '\n';
}
