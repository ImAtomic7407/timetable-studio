export const CA_CERT: string;
export const CA_DER: string;
export function lanAddresses(): string[];
export function localHostName(): string;
export function ensureDevCert(devHosts?: string): { key: Buffer; cert: Buffer };
