import type { FuseV1Config } from '@electron/fuses';
export declare const FUSES: FuseV1Config;
export declare function applyFuses(appOrBinaryPath: string): Promise<void>;
export declare function fuseProblems(current: Record<string | number, unknown>): string[];
export declare function verifyFuses(appOrBinaryPath: string): Promise<void>;
