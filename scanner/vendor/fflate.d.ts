// Types for the vendored fflate bundle: only the parts the scan uses.
export interface UnzipFileInfo { name: string; size: number; originalSize: number; compression: number; }
export function unzipSync(data: Uint8Array, opts?: { filter?: (file: UnzipFileInfo) => boolean }): Record<string, Uint8Array>;
export function zipSync(data: Record<string, Uint8Array | [Uint8Array, { level?: number }]>, opts?: { level?: number }): Uint8Array;
export function strToU8(str: string, latin1?: boolean): Uint8Array;
export function strFromU8(data: Uint8Array, latin1?: boolean): string;
