#!/usr/bin/env node
import { OpenDiff } from "./diff";
import { Explorer } from "./explorer";
declare const COMMANDS: readonly ["upload", "download", "upload-folder", "download-folder", "diff", "delete-remote", "sync", "sync-remote", "browse"];
type CliCommand = typeof COMMANDS[number];
export interface CliArgs {
    command: CliCommand;
    workspaceRoot: string;
    target: string;
    profile?: string;
    yes: boolean;
}
declare const SHUTDOWN_SIGNALS: {
    readonly SIGHUP: 1;
    readonly SIGINT: 2;
    readonly SIGTERM: 15;
};
type ShutdownSignal = keyof typeof SHUTDOWN_SIGNALS;
export declare function closeOnSignal(client: {
    close(): Promise<void>;
}, exit?: (signal: ShutdownSignal) => void, timeoutMs?: number): () => void;
export interface RunOptions {
    confirm?: (question: string) => Promise<boolean>;
    openDiff?: OpenDiff;
    openFile?: (localPath: string) => Promise<void>;
    runTui?: (explorer: Explorer) => Promise<void>;
}
export declare function parseArgs(argv: string[]): CliArgs;
export declare function promptYesNo(question: string): Promise<boolean>;
export declare function run(args: CliArgs, options?: RunOptions): Promise<void>;
export {};
//# sourceMappingURL=cli.d.ts.map