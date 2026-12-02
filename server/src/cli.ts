#!/usr/bin/env node
import * as path from "path";
import * as readline from "readline";
import type { Connection } from "vscode-languageserver/node";
import { ConfigManager } from "./config";
import { SftpClient } from "./sftp-client";
import { diffWithRemote, OpenDiff } from "./diff";

// Zed extension tidak bisa menambah item ke command palette atau context menu,
// jadi CLI ini dipanggil lewat Zed Tasks (`task: spawn`) memakai $ZED_WORKTREE_ROOT dan $ZED_FILE.
const USAGE = "Usage: zed-sftp <upload|download|upload-folder|download-folder|diff|sync> <workspace-root> [path] [--profile=name] [--yes]";

const COMMANDS = ["upload", "download", "upload-folder", "download-folder", "diff", "sync"] as const;
type CliCommand = typeof COMMANDS[number];

export interface CliArgs {
	command: CliCommand;
	workspaceRoot: string;
	target: string;
	profile?: string;
	yes: boolean;
}

export interface RunOptions {
	confirm?: (question: string) => Promise<boolean>;
	openDiff?: OpenDiff;
}

export function parseArgs(argv: string[]): CliArgs {
	const positional = argv.filter(arg => !arg.startsWith("--"));
	let profile: string | undefined;
	let yes = false;
	for (const option of argv.filter(arg => arg.startsWith("--"))) {
		const match = /^--profile=(.+)$/.exec(option);
		if (option === "--yes") yes = true;
		else if (match) profile = match[1];
		else throw new Error(`Unknown option: ${option}`);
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

	return { command: command as CliCommand, workspaceRoot, target: resolvedTarget, profile, yes };
}

// Tanpa terminal interaktif tidak ada yang bisa menjawab, jadi download ditolak kecuali memakai --yes.
export function promptYesNo(question: string): Promise<boolean> {
	if (!process.stdin.isTTY) {
		return Promise.reject(new Error("Download overwrites local files; pass --yes to confirm in non-interactive mode"));
	}
	const prompt = readline.createInterface({ input: process.stdin, output: process.stdout });
	return new Promise(resolve => prompt.question(`${question} [y/N] `, answer => {
		prompt.close();
		resolve(/^y(es)?$/i.test(answer.trim()));
	}));
}

export async function run(args: CliArgs, options: RunOptions = {}): Promise<void> {
	const configManager = new ConfigManager(args.workspaceRoot);
	const config = await configManager.loadConfig(args.profile);
	if (!config) throw new Error(`No SFTP config found in ${args.workspaceRoot}`);

	if ((args.command === "download" || args.command === "download-folder") && !args.yes) {
		const kind = args.command === "download" ? "file" : "folder";
		const confirm = options.confirm ?? promptYesNo;
		if (!(await confirm(`Download ${kind} "${path.relative(args.workspaceRoot, args.target) || "."}" from the server? Local changes will be overwritten.`))) {
			console.log("Download cancelled");
			return;
		}
	}

	// SftpClient hanya memakai connection.console untuk logging.
	const logger = { console: { log: console.log, warn: console.warn } } as unknown as Connection;
	const client = new SftpClient(config, logger, configManager);
	try {
		switch (args.command) {
			case "upload": await client.uploadFile(args.target); break;
			case "download": await client.downloadFile(args.target); break;
			case "upload-folder": await client.uploadFolder(args.target); break;
			case "download-folder": await client.downloadFolder(args.target); break;
			case "diff": await diffWithRemote(client, args.target, options.openDiff); break;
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
