import { Client as FtpClient } from "basic-ftp";
import { EventEmitter } from "events";
import type { ConnectionOptions } from "tls";
type DirFilter = (filePath: string, isDirectory: boolean) => boolean;
export interface FtpConnectOptions {
    host: string;
    port?: number;
    username: string;
    password: string;
    secure: boolean | "implicit";
    secureOptions?: ConnectionOptions;
    readyTimeout?: number;
}
export declare class FtpTransport extends EventEmitter {
    private readonly createClient;
    private ftp;
    constructor(createClient?: (timeout?: number) => FtpClient);
    connect(options: FtpConnectOptions): Promise<void>;
    end(): Promise<void>;
    private connected;
    mkdir(remoteDir: string): Promise<void>;
    put(localPath: string, remotePath: string): Promise<void>;
    get(remotePath: string, localPath: string): Promise<void>;
    delete(remotePath: string): Promise<void>;
    list(remotePath: string): Promise<Array<{
        name: string;
        type: "d" | "l" | "-";
        size: number;
        modifyTime: number;
    }>>;
    uploadDir(localDir: string, remoteDir: string, options?: {
        filter?: DirFilter;
    }): Promise<void>;
    downloadDir(remoteDir: string, localDir: string, options?: {
        filter?: DirFilter;
    }): Promise<void>;
}
export {};
//# sourceMappingURL=ftp-transport.d.ts.map