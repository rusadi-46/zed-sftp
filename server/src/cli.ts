#!/usr/bin/env node
import * as path from "path";
import type { Connection } from "vscode-languageserver/node";
import { ConfigManager } from "./config";
import { SftpClient } from "./sftp-client";

// Zed extension tidak bisa menambah item ke command palette atau context menu,
// jadi CLI ini dipanggil lewat Zed Tasks (`task: spawn`) memakai $ZED_WORKTREE_ROOT dan $ZED_FILE.
const USAGE = "Usage: zed-sftp <upload|download|upload-folder|download-folder|sync> <workspace-root> [path] [--profile=name]";

const COMMANDS = ["upload", "download", "upload-folder", "download-folder", "sync"] as const;
type CliCommand = typeof COMMANDS[number];

export interface CliArgs {
	command: CliCommand;
	workspaceRoot: string;
	target: string;
	profile?: string;
}

export function parseArgs(argv: string[]): CliArgs {
	const positional = argv.filter(arg => !arg.startsWith("--"));
	let profile: string | undefined;
	for (const option of argv.filter(arg => arg.startsWith("--"))) {
		const match = /^--profile=(.+)$/.exec(option);
		if (!match) throw new Error(`Unknown option: ${option}`);
		profile = match[1];
	}

	const [command, root, target] = positional;
	if (!COMMANDS.includes(command as CliCommand)) throw new Error(USAGE);
	if (!root) throw new Error("Missing workspace root");
	if (command !== "sync" && !target) throw new Error(`Command ${command} requires a path`);

	const workspaceRoot = path.resolve(root);
	const resolvedTarget = path.resolve(workspaceRoot, target ?? ".");
	const relative = path.relative(workspaceRoot, resolvedTarget);
	if (relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative)) {
		throw new Error(`Path is outside the workspace: ${resolvedTarget}`);
	}

	return { command: command as CliCommand, workspaceRoot, target: resolvedTarget, profile };
}

export async function run(args: CliArgs): Promise<void> {
	const configManager = new ConfigManager(args.workspaceRoot);
	const config = await configManager.loadConfig(args.profile);
	if (!config) throw new Error(`No SFTP config found in ${args.workspaceRoot}`);

	// SftpClient hanya memakai connection.console untuk logging.
	const logger = { console: { log: console.log, warn: console.warn } } as unknown as Connection;
	const client = new SftpClient(config, logger, configManager);
	try {
		switch (args.command) {
			case "upload": await client.uploadFile(args.target); break;
			case "download": await client.downloadFile(args.target); break;
			case "upload-folder": await client.uploadFolder(args.target); break;
			case "download-folder": await client.downloadFolder(args.target); break;
			case "sync": await client.syncFolder(args.workspaceRoot); break;
		}
	} finally {
		await client.close();
	}
}

if (require.main === module) {
	(async () => {
		try {
			await run(parseArgs(process.argv.slice(2)));
		} catch (error) {
			console.error(error instanceof Error ? error.message : String(error));
			process.exitCode = 1;
		}
	})();
}
