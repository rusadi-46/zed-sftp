import { FSWatcher } from "chokidar";
export interface WatcherOptions {
    root: string;
    files: string;
    autoUpload: boolean;
    autoDelete: boolean;
    shouldIgnore: (filePath: string) => boolean;
    skipUpload: (filePath: string) => boolean;
    upload: (filePath: string) => Promise<void>;
    deleteRemote: (filePath: string) => Promise<void>;
    onError: (message: string) => void;
    stabilityMs?: number;
}
export declare function startWatcher(options: WatcherOptions): FSWatcher;
//# sourceMappingURL=watcher.d.ts.map