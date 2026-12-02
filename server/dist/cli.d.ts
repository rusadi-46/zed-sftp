#!/usr/bin/env node
declare const COMMANDS: readonly ["upload", "download", "upload-folder", "download-folder", "sync"];
type CliCommand = typeof COMMANDS[number];
export interface CliArgs {
    command: CliCommand;
    workspaceRoot: string;
    target: string;
    profile?: string;
}
export declare function parseArgs(argv: string[]): CliArgs;
export declare function run(args: CliArgs): Promise<void>;
export {};
//# sourceMappingURL=cli.d.ts.map