#!/usr/bin/env node
"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.parseArgs = parseArgs;
exports.promptYesNo = promptYesNo;
exports.run = run;
const path = __importStar(require("path"));
const readline = __importStar(require("readline"));
const config_1 = require("./config");
const sftp_client_1 = require("./sftp-client");
const diff_1 = require("./diff");
// Zed extension tidak bisa menambah item ke command palette atau context menu,
// jadi CLI ini dipanggil lewat Zed Tasks (`task: spawn`) memakai $ZED_WORKTREE_ROOT dan $ZED_FILE.
const USAGE = "Usage: zed-sftp <upload|download|upload-folder|download-folder|diff|delete-remote|sync|sync-remote> <workspace-root> [path] [--profile=name] [--yes]";
const COMMANDS = ["upload", "download", "upload-folder", "download-folder", "diff", "delete-remote", "sync", "sync-remote"];
function parseArgs(argv) {
    const positional = argv.filter(arg => !arg.startsWith("--"));
    let profile;
    let yes = false;
    for (const option of argv.filter(arg => arg.startsWith("--"))) {
        const match = /^--profile=(.+)$/.exec(option);
        if (option === "--yes")
            yes = true;
        else if (match)
            profile = match[1];
        else
            throw new Error(`Unknown option: ${option}`);
    }
    const [command, root, target] = positional;
    if (!COMMANDS.includes(command))
        throw new Error(USAGE);
    if (!root)
        throw new Error("Missing workspace root");
    if (command !== "sync" && command !== "sync-remote" && !target)
        throw new Error(`Command ${command} requires a path`);
    const workspaceRoot = path.resolve(root);
    const resolvedTarget = path.resolve(workspaceRoot, target ?? ".");
    const relative = path.relative(workspaceRoot, resolvedTarget);
    if (relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative)) {
        throw new Error(`Path is outside the workspace: ${resolvedTarget}`);
    }
    return { command: command, workspaceRoot, target: resolvedTarget, profile, yes };
}
// Tanpa terminal interaktif tidak ada yang bisa menjawab, jadi perintah berisiko ditolak kecuali memakai --yes.
function promptYesNo(question) {
    if (!process.stdin.isTTY) {
        return Promise.reject(new Error("This command overwrites or deletes files; pass --yes to confirm in non-interactive mode"));
    }
    const prompt = readline.createInterface({ input: process.stdin, output: process.stdout });
    return new Promise(resolve => prompt.question(`${question} [y/N] `, answer => {
        prompt.close();
        resolve(/^y(es)?$/i.test(answer.trim()));
    }));
}
function confirmationFor(args) {
    const name = path.relative(args.workspaceRoot, args.target) || ".";
    switch (args.command) {
        case "download": return `Download file "${name}" from the server? Local changes will be overwritten.`;
        case "download-folder": return `Download folder "${name}" from the server? Local changes will be overwritten.`;
        case "sync-remote": return "Download all remote files into this workspace? Local changes will be overwritten.";
        case "delete-remote": return `Delete "${name}" from the server? The local file is kept. This cannot be undone.`;
        default: return null;
    }
}
async function run(args, options = {}) {
    const configManager = new config_1.ConfigManager(args.workspaceRoot);
    const config = await configManager.loadConfig(args.profile);
    if (!config)
        throw new Error(`No SFTP config found in ${args.workspaceRoot}`);
    const question = confirmationFor(args);
    if (question && !args.yes && !(await (options.confirm ?? promptYesNo)(question))) {
        console.log("Cancelled");
        return;
    }
    // SftpClient hanya memakai connection.console untuk logging.
    const logger = { console: { log: console.log, warn: console.warn } };
    const client = new sftp_client_1.SftpClient(config, logger, configManager);
    try {
        switch (args.command) {
            case "upload":
                await client.uploadFile(args.target);
                break;
            case "download":
                await client.downloadFile(args.target);
                break;
            case "upload-folder":
                await client.uploadFolder(args.target);
                break;
            case "download-folder":
                await client.downloadFolder(args.target);
                break;
            case "diff":
                await (0, diff_1.diffWithRemote)(client, args.target, options.openDiff);
                break;
            case "delete-remote":
                await client.deleteRemote(args.target);
                break;
            case "sync":
                await client.syncFolder();
                break;
            case "sync-remote":
                await client.syncRemoteToLocal();
                break;
        }
    }
    finally {
        await client.close();
    }
}
if (require.main === module) {
    (async () => {
        try {
            await run(parseArgs(process.argv.slice(2)));
        }
        catch (error) {
            console.error(error instanceof Error ? error.message : String(error));
            process.exitCode = 1;
        }
    })();
}
//# sourceMappingURL=cli.js.map