import { Connection } from 'vscode-languageserver';
import { SftpConfig, ConfigManager } from './config';
export declare class SftpClient {
    private client;
    private config;
    private connection;
    private configManager;
    private isConnected;
    private connectPromise;
    private reconnectPromise;
    constructor(config: SftpConfig, connection: Connection, configManager: ConfigManager);
    private createTransport;
    updateConfig(config: SftpConfig): Promise<void>;
    private markDisconnected;
    private connect;
    private protocolName;
    private establishConnection;
    private hostKeyError;
    private verifyHostKey;
    private disconnect;
    private isConnectionFailure;
    private executeWithReconnect;
    reconnect(): Promise<void>;
    private resetConnection;
    private localFilter;
    private isSymlinkOutsideContext;
    private remoteFilter;
    uploadFile(localPath: string): Promise<void>;
    downloadFile(localPath: string): Promise<void>;
    downloadRemoteCopy(localPath: string, targetPath: string): Promise<void>;
    uploadFolder(localFolderPath: string): Promise<void>;
    downloadFolder(localFolderPath: string): Promise<void>;
    syncFolder(): Promise<void>;
    syncRemoteToLocal(): Promise<void>;
    deleteRemote(localPath: string): Promise<void>;
    onTransfer(listener: (event: {
        source: string;
        destination: string;
    }) => void): () => void;
    listRemoteFiles(remotePath: string): Promise<string[]>;
    deleteRemoteFile(remotePath: string): Promise<void>;
    close(): Promise<void>;
}
//# sourceMappingURL=sftp-client.d.ts.map