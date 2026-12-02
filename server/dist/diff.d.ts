import type { SftpClient } from "./sftp-client";
export type OpenDiff = (remoteCopy: string, localPath: string) => Promise<void>;
export declare const openDiffInZed: OpenDiff;
export declare const openFileInZed: (localPath: string) => Promise<void>;
export declare function diffWithRemote(client: SftpClient, localPath: string, openDiff?: OpenDiff): Promise<string>;
//# sourceMappingURL=diff.d.ts.map