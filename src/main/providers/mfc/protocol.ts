// MyFreeCams chat protocol: the small part we need. Reference: MFCAuto (MIT, github.com/Damianonymous/MFCAuto),
// confirmed by the MFC check on 2026-12-04 (docs/feasibility-0a.md).
import type { CheckResult } from '../types.ts';

export const FC = { NULL: 0, LOGIN: 1, SESSIONSTATE: 20, USERNAMELOOKUP: 10 } as const;
export const LOGIN_VERSION_WEBSOCKET = 20080910;
export const HELLO = 'fcsws_20180422\n\0';
/** Model ids sometimes arrive as "room ids", which are the user id plus this. */
const ROOM_ID_OFFSET = 100_000_000;

export interface Packet {
  type: number;
  from: number;
  to: number;
  a1: number;
  a2: number;
  /** Parsed JSON when the payload is JSON, the raw text otherwise, undefined when empty. */
  body: unknown;
}

export function encode(type: number, to: number, a1: number, a2: number, msg?: string, session = 0): string {
  return `${type} ${session} ${to} ${a1} ${a2}${msg ? ` ${msg}` : ''}\n\0`;
}

/** Splits the websocket stream into packets. Each packet is a 6-digit length, then "type from to a1 a2 payload". */
export class PacketReader {
  private buf = '';

  push(chunk: string): Packet[] {
    this.buf += chunk;
    const out: Packet[] = [];
    while (this.buf.length >= 6) {
      const len = Number.parseInt(this.buf.slice(0, 6), 10);
      if (!Number.isFinite(len) || len < 0) {
        this.buf = ''; // out of sync: drop and wait for the next packet
        break;
      }
      if (this.buf.length < 6 + len) break;
      const raw = this.buf.slice(6, 6 + len);
      this.buf = this.buf.slice(6 + len);
      const head = raw.split(' ', 5);
      const nums = head.map((s) => Number.parseInt(s, 10));
      if (nums.length < 5 || nums.some((n) => !Number.isFinite(n))) continue;
      const rest = raw.slice(head.join(' ').length + 1);
      let body: unknown;
      if (rest.length > 0) {
        try {
          body = JSON.parse(decodeURIComponent(rest));
        } catch {
          body = rest;
        }
      }
      const [type, from, to, a1, a2] = nums as [number, number, number, number, number];
      out.push({ type, from, to, a1, a2, body });
    }
    return out;
  }
}

export function normaliseUid(id: number): number {
  return id > ROOM_ID_OFFSET ? id - ROOM_ID_OFFSET : id;
}

export interface ModelInfo {
  uid: number;
  name: string | null;
  vs: number | null;
  camserv: number | null;
  /** Video system letter; "a" models use a different picture address. */
  phase: string | null;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Reads a lookup answer or a session-state update. Returns null if it carries nothing usable. */
export function readModel(body: unknown, fallbackId = 0): ModelInfo | null {
  if (!isRecord(body)) return null;
  const rawUid = typeof body.uid === 'number' && body.uid > 0 ? body.uid : fallbackId;
  if (!rawUid) return null;
  const u = isRecord(body.u) ? body.u : {};
  return {
    uid: normaliseUid(rawUid),
    name: typeof body.nm === 'string' ? body.nm : null,
    vs: typeof body.vs === 'number' ? body.vs : null,
    camserv: typeof u.camserv === 'number' && u.camserv > 0 ? u.camserv : null,
    phase: typeof u.phase === 'string' && /^[a-z]$/i.test(u.phase) ? u.phase.toLowerCase() : null,
  };
}

const SHOWS: Record<number, string> = { 2: 'Away', 12: 'Private show', 13: 'Group show', 14: 'Club show' };

/** Maps MFC's video state to a room state. 0 public, 2 away, 12 private, 13 group, 14 club, 90 camera off, 127 offline. */
export function resultFromVideoState(vs: number, now: number): CheckResult {
  if (vs === 0) return { status: 'live', liveSince: null, liveSinceExact: false };
  const show = SHOWS[vs];
  if (show) return { status: 'private', detail: show };
  if (vs === 90) return { status: 'offline', lastOnline: now }; // online, camera off
  return { status: 'offline', lastOnline: null };
}
