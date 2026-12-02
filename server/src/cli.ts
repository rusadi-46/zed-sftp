#!/usr/bin/env node
import * as fs from "fs";
import * as path from "path";
import * as readline from "readline";
import type { Connection } from "vscode-languageserver/node";
import { ConfigManager } from "./config";
import { SftpClient } from "./sftp-client";
import { diffWithRemote, OpenDiff, openFileInZed } from "./diff";
import { Explorer, Key } from "./explorer";

// Zed extension tidak bisa menambah item ke command palette atau context menu,
// jadi CLI ini dipanggil lewat Zed Tasks (`task: spawn`) memakai $ZED_WORKTREE_ROOT dan $ZED_FILE.
const USAGE = "Usage: zed-sftp <upload|download|upload-folder|download-folder|diff|delete-remote|sync|sync-remote|browse> <workspace-root> [path] [--profile=name] [--yes]";

const COMMANDS = ["upload", "download", "upload-folder", "download-folder", "diff", "delete-remote", "sync", "sync-remote", "browse"] as const;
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
	openFile?: (localPath: string) => Promise<void>;
	runTui?: (explorer: Explorer) => Promise<void>;
}

// Mulai dari folder remote pasangan path yang diberikan (mis. folder file aktif); kembali ke root
// bila path di luar context atau folder itu belum ada di server.
async function openStartFolder(explorer: Explorer, args: CliArgs, configManager: ConfigManager, remoteRoot: string): Promise<void> {
	let localDir = args.target;
	if (fs.existsSync(localDir) && !fs.statSync(localDir).isDirectory()) localDir = path.dirname(localDir);
	const start = args.target === args.workspaceRoot ? null : configManager.getRemotePath(localDir);
	if (start && start !== remoteRoot) {
		try {
			await explorer.load(start);
			return;
		} catch (error) {
			await explorer.load(remoteRoot);
			explorer.message = `Started at the remote root: ${error instanceof Error ? error.message : String(error)}`;
			return;
		}
	}
	await explorer.load(remoteRoot);
}

// Explorer memakai layar alternatif terminal agar isi terminal task dipulihkan saat keluar.
async function runExplorerTui(explorer: Explorer): Promise<void> {
	const { stdin, stdout } = process;
	if (!stdin.isTTY || !stdout.isTTY) {
		throw new Error("browse needs an interactive terminal; run it from the \"SFTP: Browse Remote\" task or a terminal");
	}

	const draw = () =>
		stdout.write(`\x1b[H\x1b[2J${explorer.render(stdout.columns || 80, stdout.rows || 24).join("\r\n")}`);
	readline.emitKeypressEvents(stdin);
	stdin.setRawMode(true);
	stdout.write("\x1b[?1049h\x1b[?25l");
	let onKey: ((input: string, key: Key | undefined) => void) | undefined;
	try {
		draw();
		await new Promise<void>((resolve) => {
			onKey = (_input, key) => {
				const pending = explorer.handleKey(key ?? {});
				draw();
				pending
					.catch((error) => {
						explorer.message = `Error: ${error instanceof Error ? error.message : String(error)}`;
					})
					.then(() => {
						draw();
						if (explorer.done) resolve();
					});
			};
			stdin.on("keypress", onKey);
			stdout.on("resize", draw);
		});
	} finally {
		if (onKey) stdin.off("keypress", onKey);
		stdout.off("resize", draw);
		stdin.setRawMode(false);
		stdin.pause();
		stdout.write("\x1b[?25h\x1b[?1049l");
	}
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
	if (command !== "sync" && command !== "sync-remote" && command !== "browse" && !target) throw new Error(`Command ${command} requires a path`);

	const workspaceRoot = path.resolve(root);
	const resolvedTarget = path.resolve(workspaceRoot, target ?? ".");
	const relative = path.relative(workspaceRoot, resolvedTarget);
	if (relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative)) {
		throw new Error(`Path is outside the workspace: ${resolvedTarget}`);
	}

	return { command: command as CliCommand, workspaceRoot, target: resolvedTarget, profile, yes };
}

// Tanpa terminal interaktif tidak ada yang bisa menjawab, jadi perintah berisiko ditolak kecuali memakai --yes.
export function promptYesNo(question: string): Promise<boolean> {
	if (!process.stdin.isTTY) {
		return Promise.reject(new Error("This command overwrites or deletes files; pass --yes to confirm in non-interactive mode"));
	}
	const prompt = readline.createInterface({ input: process.stdin, output: process.stdout });
	return new Promise(resolve => prompt.question(`${question} [y/N] `, answer => {
		prompt.close();
		resolve(/^y(es)?$/i.test(answer.trim()));
	}));
}

function confirmationFor(args: CliArgs): string | null {
	const name = path.relative(args.workspaceRoot, args.target) || ".";
	switch (args.command) {
		case "download": return `Download file "${name}" from the server? Local changes will be overwritten.`;
		case "download-folder": return `Download folder "${name}" from the server? Local changes will be overwritten.`;
		case "sync-remote": return "Download all remote files into this workspace? Local changes will be overwritten.";
		case "delete-remote": return `Delete "${name}" from the server? The local file is kept. This cannot be undone.`;
		default: return null;
	}
}

export async function run(args: CliArgs, options: RunOptions = {}): Promise<void> {
	const configManager = new ConfigManager(args.workspaceRoot);
	const config = await configManager.loadConfig(args.profile);
	if (!config) throw new Error(`No SFTP config found in ${args.workspaceRoot}`);

	const question = confirmationFor(args);
	if (question && !args.yes && !(await (options.confirm ?? promptYesNo)(question))) {
		console.log("Cancelled");
		return;
	}

	// SftpClient hanya memakai connection.console untuk logging. Di explorer, output ke stdout akan
	// merusak tampilan, jadi peringatan diarahkan ke baris status.
	let warn: (message: string) => void = console.warn;
	const quiet = args.command === "browse";
	const logger = {
		console: { log: quiet ? () => {} : console.log, warn: (message: string) => warn(message) },
	} as unknown as Connection;
	const client = new SftpClient(config, logger, configManager);
	try {
		if (args.command === "browse") {
			const remoteRoot = client.remoteRoot();
			const explorer = new Explorer({
				title: `${(config.protocol ?? "sftp").toUpperCase()} ${config.host}`,
				remoteRoot,
				localRoot: configManager.getContextPath(),
				list: (dir) => client.listRemote(dir),
				isIgnored: (localPath) => configManager.shouldIgnore(localPath),
				localExists: (localPath) => fs.existsSync(localPath),
				download: (localPath, isDirectory) => (isDirectory ? client.downloadFolder(localPath) : client.downloadFile(localPath)),
				upload: (localPath, isDirectory) => (isDirectory ? client.uploadFolder(localPath) : client.uploadFile(localPath)),
				deleteRemote: (localPath) => client.deleteRemote(localPath),
				diff: async (localPath) => {
					await diffWithRemote(client, localPath, options.openDiff);
				},
				open: options.openFile ?? openFileInZed,
			});
			warn = (message) => {
				explorer.message = message;
			};
			await openStartFolder(explorer, args, configManager, remoteRoot);
			await (options.runTui ?? runExplorerTui)(explorer);
			return;
		}

		switch (args.command) {
			case "upload": await client.uploadFile(args.target); break;
			case "download": await client.downloadFile(args.target); break;
			case "upload-folder": await client.uploadFolder(args.target); break;
			case "download-folder": await client.downloadFolder(args.target); break;
			case "diff": await diffWithRemote(client, args.target, options.openDiff); break;
			case "delete-remote": await client.deleteRemote(args.target); break;
			case "sync": await client.syncFolder(); break;
			case "sync-remote": await client.syncRemoteToLocal(); break;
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
