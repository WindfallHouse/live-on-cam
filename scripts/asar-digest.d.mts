export declare const SENTINEL: Buffer;
export declare const PAYLOAD_LEN: number;
export declare const ASAR_KEY: string;
export interface IntegrityEntry { key: string; algorithm: string; hash: string }
export declare function asarHeaderString(bytes: Buffer): string;
export declare function asarHeaderHash(bytes: Buffer): string;
export declare function plistIntegrity(xml: string): IntegrityEntry;
export declare function integrityDigest(entry: IntegrityEntry): Buffer;
export declare function payloadFor(digest: Buffer): Buffer;
export declare function sentinelOffsets(binary: Buffer): number[];
export declare function slotIsEmpty(binary: Buffer, offset: number): boolean;
export declare function slotState(binary: Buffer, offset: number, payload: Buffer): 'empty' | 'same' | 'other';
export declare function planDigest(app: string): { framework: string; offset: number; payload: Buffer; state: 'empty' | 'same' | 'other' };
export declare function writeDigest(app: string): 'written' | 'already written';
export declare function checkDigest(app: string): boolean;
