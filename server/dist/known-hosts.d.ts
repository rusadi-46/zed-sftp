export type HostKeyStatus = "match" | "mismatch" | "unknown" | "revoked";
export declare function checkHostKey(contents: string[], hosts: string[], port: number, key: Buffer): HostKeyStatus;
export declare function hostKeyAlgorithms(contents: string[], hosts: string[], port: number): string[];
export declare function readKnownHosts(files: string[]): string[];
//# sourceMappingURL=known-hosts.d.ts.map