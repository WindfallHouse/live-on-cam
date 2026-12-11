// One guest connection to MyFreeCams' chat servers, the same kind a visitor's browser opens.
// It answers name or id lookups and reports status changes for models as they happen.
import { encode, FC, HELLO, LOGIN_VERSION_WEBSOCKET, type ModelInfo, PacketReader, readModel } from './protocol.ts';

/** The parts of the standard WebSocket the client uses, so tests can pass a fake. */
export interface SocketLike {
  send(data: string): void;
  close(): void;
  addEventListener(type: 'open' | 'close' | 'error', fn: () => void): void;
  addEventListener(type: 'message', fn: (ev: { data: unknown }) => void): void;
}

export interface MfcClientDeps {
  fetchText: (url: string) => Promise<string>;
  openSocket: (url: string) => SocketLike;
  /** A model's status changed somewhere on the site. */
  onModel?: (info: ModelInfo) => void;
  now?: () => number;
  /** Ping interval; MFC wants one every 15 s on websockets (MFCAuto). */
  keepAliveMs?: number;
  /** Drop the connection when nothing arrives for this long. */
  silenceMs?: number;
  connectTimeoutMs?: number;
  lookupTimeoutMs?: number;
}

/** Running totals of the connection's own work (not the page requests), for the refresh timing report. */
export interface MfcStats {
  connects: number;
  connectFailures: number;
  /** Time spent connecting and logging in, the server list included. */
  connectMs: number;
  /** Of which reading the server list. */
  listMs: number;
  lookups: number;
  /** Time from sending a lookup to its answer (or its time-out). */
  lookupMs: number;
  slowestLookupMs: number;
  timeouts: number;
}

export const emptyMfcStats = (): MfcStats => ({ connects: 0, connectFailures: 0, connectMs: 0, listMs: 0, lookups: 0, lookupMs: 0, slowestLookupMs: 0, timeouts: 0 });

/** What happened between two readings (slowestLookupMs is the later reading's). */
export function diffMfcStats(before: MfcStats, after: MfcStats): MfcStats {
  return {
    connects: after.connects - before.connects, connectFailures: after.connectFailures - before.connectFailures,
    connectMs: after.connectMs - before.connectMs, listMs: after.listMs - before.listMs, lookups: after.lookups - before.lookups,
    lookupMs: after.lookupMs - before.lookupMs, slowestLookupMs: after.slowestLookupMs, timeouts: after.timeouts - before.timeouts,
  };
}

export class MfcUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MfcUnavailableError';
  }
}

export class MfcClient {
  private d: Required<Omit<MfcClientDeps, 'onModel'>> & Pick<MfcClientDeps, 'onModel'>;
  private socket: SocketLike | null = null;
  private ready: Promise<void> | null = null;
  private reader = new PacketReader();
  private session = 0;
  private nextQuery = 20;
  private pending = new Map<number, { resolve: (info: ModelInfo | null) => void; reject: (err: Error) => void }>();
  private timers: Array<ReturnType<typeof setInterval>> = [];
  private lastPacketAt = 0;
  /** Latest known video server per model id, for pictures. */
  readonly camserv = new Map<number, number>();
  /** Latest known video system letter per model id (kept for reference; pictures do not need it). */
  readonly phase = new Map<number, string>();
  /** Video server number to picture server number, from MFC's server list (e.g. 1693 -> "video993" -> 993). */
  private snapServers = new Map<number, number>();
  private configReadAt = 0;
  private configReading: Promise<void> | null = null;
  private counts = emptyMfcStats();

  constructor(deps: MfcClientDeps) {
    this.d = {
      now: Date.now,
      keepAliveMs: 15_000,
      silenceMs: 90_000,
      connectTimeoutMs: 15_000,
      lookupTimeoutMs: 10_000,
      ...deps,
    };
  }

  stats(): MfcStats {
    return { ...this.counts };
  }

  get connected(): boolean {
    return this.socket !== null && this.ready !== null;
  }

  /** Connects and logs in as a guest, once; later calls reuse the connection. */
  ensureReady(): Promise<void> {
    if (!this.ready) {
      const started = this.d.now();
      this.ready = this.connect().then(
        () => { this.counts.connects++; this.counts.connectMs += this.d.now() - started; },
        (err: unknown) => {
          this.counts.connectFailures++;
          this.counts.connectMs += this.d.now() - started;
          this.drop();
          throw err;
        },
      );
    }
    return this.ready;
  }

  private async connect(): Promise<void> {
    let servers: string[];
    try {
      const config = await this.readConfig();
      servers = Object.keys(config.websocket_servers ?? {}).filter((s) => /^[a-z0-9-]+$/i.test(s));
    } catch {
      throw new MfcUnavailableError('Could not read the MyFreeCams server list');
    }
    const server = servers[Math.floor(Math.random() * servers.length)];
    if (!server) throw new MfcUnavailableError('MyFreeCams listed no chat servers');

    const socket = this.d.openSocket(`wss://${server}.myfreecams.com/fcsl`);
    this.socket = socket;
    this.reader = new PacketReader();
    this.lastPacketAt = this.d.now();

    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new MfcUnavailableError('MyFreeCams did not answer the login')), this.d.connectTimeoutMs);
      const done = (err?: Error) => {
        clearTimeout(timer);
        if (err) reject(err);
        else resolve();
      };
      socket.addEventListener('open', () => {
        socket.send(HELLO);
        socket.send(encode(FC.LOGIN, 0, LOGIN_VERSION_WEBSOCKET, 0, '1/guest:guest'));
      });
      socket.addEventListener('error', () => done(new MfcUnavailableError('Could not connect to MyFreeCams')));
      socket.addEventListener('close', () => {
        done(new MfcUnavailableError('MyFreeCams closed the connection'));
        if (this.socket === socket) this.drop();
      });
      socket.addEventListener('message', (ev) => {
        const text = typeof ev.data === 'string' ? ev.data : ev.data instanceof ArrayBuffer ? new TextDecoder().decode(ev.data) : String(ev.data);
        this.lastPacketAt = this.d.now();
        for (const p of this.reader.push(text)) {
          if (p.type === FC.LOGIN) {
            this.session = p.to;
            done();
          } else if (p.type === FC.USERNAMELOOKUP) {
            const waiting = this.pending.get(p.a1);
            if (waiting) {
              this.pending.delete(p.a1);
              waiting.resolve(readModel(p.body));
            }
          } else if (p.type === FC.SESSIONSTATE) {
            const info = readModel(p.body, p.a2);
            if (info) {
              this.remember(info);
              if (info.vs !== null) this.d.onModel?.(info);
            }
          }
        }
      });
    });

    // Keep the connection alive, and drop it if MFC goes quiet (the next lookup reconnects).
    this.timers.push(setInterval(() => {
      if (this.d.now() - this.lastPacketAt > this.d.silenceMs) {
        this.drop();
        return;
      }
      try {
        this.socket?.send(encode(FC.NULL, 0, 0, 0, undefined, this.session));
      } catch {
        this.drop();
      }
    }, this.d.keepAliveMs));
  }

  /** Reads MFC's public server list: chat servers to connect to, and which picture server each video server uses. */
  private async readConfig(): Promise<Record<string, unknown> & { websocket_servers?: Record<string, unknown> }> {
    const started = this.d.now();
    let config: Record<string, unknown>;
    try {
      config = JSON.parse(await this.d.fetchText(`https://www.myfreecams.com/_js/serverconfig.js?nc=${started}`)) as Record<string, unknown>;
    } finally {
      this.counts.listMs += this.d.now() - started;
    }
    this.configReadAt = this.d.now();
    const map = new Map<number, number>();
    // MFC check 2026-12-04: wzobs_servers named the server that served live pictures for all three live rooms.
    for (const section of ['wzobs_servers', 'wzext_servers', 'ngvideo_servers', 'h5video_servers', 'video_servers']) {
      const entries = config[section];
      if (!entries || typeof entries !== 'object' || Array.isArray(entries)) continue;
      for (const [key, name] of Object.entries(entries)) {
        const from = Number(key);
        const to = Number(String(name).match(/^video(\d+)$/)?.[1]);
        if (from > 0 && to > 0 && !map.has(from)) map.set(from, to);
      }
    }
    if (map.size) this.snapServers = map;
    return config;
  }

  /**
   * The picture server for a video server, or null when the list does not name it. An unknown number makes the
   * list be read again, at most every 10 minutes, since MFC adds servers.
   */
  snapServer(camserv: number): number | null {
    const known = this.snapServers.get(camserv);
    if (known) return known;
    if (!this.configReading && this.d.now() - this.configReadAt > 10 * 60 * 1000) {
      this.configReading = this.readConfig().then(() => undefined, () => undefined).finally(() => { this.configReading = null; });
    }
    return null;
  }

  /** Looks a model up by name or by id. Resolves null when MFC does not know her. */
  async lookup(who: string | number): Promise<ModelInfo | null> {
    await this.ensureReady();
    const socket = this.socket;
    if (!socket) throw new MfcUnavailableError('Not connected to MyFreeCams');
    const id = this.nextQuery++;
    const asked = this.d.now();
    const answered = (): void => {
      const took = Math.max(0, this.d.now() - asked);
      this.counts.lookups++;
      this.counts.lookupMs += took;
      this.counts.slowestLookupMs = Math.max(this.counts.slowestLookupMs, took);
    };
    const info = await new Promise<ModelInfo | null>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        this.counts.timeouts++;
        answered();
        reject(new MfcUnavailableError('MyFreeCams did not answer in time'));
      }, this.d.lookupTimeoutMs);
      this.pending.set(id, {
        resolve: (v) => { clearTimeout(timer); answered(); resolve(v); },
        reject: (err) => { clearTimeout(timer); reject(err); },
      });
      if (typeof who === 'number') socket.send(encode(FC.USERNAMELOOKUP, 0, id, who, undefined, this.session));
      else socket.send(encode(FC.USERNAMELOOKUP, 0, id, 0, who, this.session));
    });
    if (info) this.remember(info);
    return info;
  }

  /** Keeps what pictures need. Updates often leave fields out, so only present values are stored. */
  private remember(info: ModelInfo): void {
    if (info.camserv) this.camserv.set(info.uid, info.camserv);
    if (info.phase) this.phase.set(info.uid, info.phase);
  }

  /** Closes the connection; the next lookup opens a new one. */
  drop(): void {
    this.timers.forEach(clearInterval);
    this.timers = [];
    const s = this.socket;
    this.socket = null;
    this.ready = null;
    // A dropped connection is a failed check, never a "not found".
    for (const waiting of this.pending.values()) waiting.reject(new MfcUnavailableError('Connection to MyFreeCams was lost'));
    this.pending.clear();
    try {
      s?.close();
    } catch {
      // already closed
    }
  }
}
