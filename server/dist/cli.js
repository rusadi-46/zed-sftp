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
exports.closeOnSignal = closeOnSignal;
exports.parseArgs = parseArgs;
exports.promptYesNo = promptYesNo;
exports.run = run;
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const readline = __importStar(require("readline"));
const config_1 = require("./config");
const sftp_client_1 = require("./sftp-client");
const diff_1 = require("./diff");
const explorer_1 = require("./explorer");
// Zed extension tidak bisa menambah item ke command palette atau context menu,
// jadi CLI ini dipanggil lewat Zed Tasks (`task: spawn`) memakai $ZED_WORKTREE_ROOT dan $ZED_FILE.
const USAGE = "Usage: zed-sftp <upload|download|upload-folder|download-folder|diff|delete-remote|sync|sync-remote|browse> <workspace-root> [path] [--profile=name] [--yes]";
const COMMANDS = ["upload", "download", "upload-folder", "download-folder", "diff", "delete-remote", "sync", "sync-remote", "browse"];
const SHUTDOWN_SIGNALS = { SIGHUP: 1, SIGINT: 2, SIGTERM: 15 };
// SIGHUP berarti terminal sudah ditutup. process.exit() akan memulihkan mode TTY yang hilang, gagal
// dengan EIO, lalu Node abort; mengirim ulang sinyal dengan aksi default kernel menghindari jalur itu.
function exitForSignal(signal) {
    if (signal === "SIGHUP") {
        process.removeAllListeners("SIGHUP");
        process.kill(process.pid, "SIGHUP");
        return;
    }
    process.exit(128 + SHUTDOWN_SIGNALS[signal]);
}
// Menutup tab terminal Zed mengirim SIGHUP. Tanpa handler, Node langsung mati dan socket diputus OS
// tanpa salam penutup ke server; di sini koneksi ditutup dulu, dengan batas waktu agar tidak menggantung.
function closeOnSignal(client, exit = exitForSignal, timeoutMs = 2000) {
    let closing = false;
    const handlers = Object.keys(SHUTDOWN_SIGNALS).map((signal) => {
        const handler = () => {
            if (closing)
                return;
            closing = true;
            const timer = setTimeout(() => exit(signal), timeoutMs);
            // close() tidak pernah reject: kegagalan menutup sudah dicatat oleh SftpClient.disconnect.
            client.close().finally(() => {
                clearTimeout(timer);
                exit(signal);
            });
        };
        process.on(signal, handler);
        return [signal, handler];
    });
    return () => handlers.forEach(([signal, handler]) => process.off(signal, handler));
}
// Mulai dari folder remote pasangan path yang diberikan (mis. folder file aktif); kembali ke root
// bila path di luar context atau folder itu belum ada di server.
async function openStartFolder(explorer, args, configManager, remoteRoot) {
    let localDir = args.target;
    if (fs.existsSync(localDir) && !fs.statSync(localDir).isDirectory())
        localDir = path.dirname(localDir);
    const start = args.target === args.workspaceRoot ? null : configManager.getRemotePath(localDir);
    if (start && start !== remoteRoot) {
        try {
            await explorer.load(start);
            return;
        }
        catch (error) {
            await explorer.load(remoteRoot);
            explorer.message = `Started at the remote root: ${error instanceof Error ? error.message : String(error)}`;
            return;
        }
    }
    await explorer.load(remoteRoot);
}
// Explorer memakai layar alternatif terminal agar isi terminal task dipulihkan saat keluar.
async function runExplorerTui(explorer) {
    const { stdin, stdout } = process;
    if (!stdin.isTTY || !stdout.isTTY) {
        throw new Error("browse needs an interactive terminal; run it from the \"SFTP: Browse Remote\" task or a terminal");
    }
    const draw = () => stdout.write(`\x1b[H\x1b[2J${explorer.render(stdout.columns || 80, stdout.rows || 24).join("\r\n")}`);
    // Juga dijalankan saat proses keluar karena SIGINT/SIGTERM di tengah explorer.
    const restoreScreen = () => stdout.write("\x1b[?25h\x1b[?1049l");
    readline.emitKeypressEvents(stdin);
    stdin.setRawMode(true);
    stdout.write("\x1b[?1049h\x1b[?25l");
    process.once("exit", restoreScreen);
    let onKey;
    try {
        draw();
        await new Promise((resolve) => {
            onKey = (_input, key) => {
                const pending = explorer.handleKey(key ?? {});
                draw();
                pending
                    .catch((error) => {
                    explorer.message = `Error: ${error instanceof Error ? error.message : String(error)}`;
                })
                    .then(() => {
                    draw();
                    if (explorer.done)
                        resolve();
                });
            };
            stdin.on("keypress", onKey);
            stdout.on("resize", draw);
        });
    }
    finally {
        if (onKey)
            stdin.off("keypress", onKey);
        stdout.off("resize", draw);
        stdin.setRawMode(false);
        stdin.pause();
        process.off("exit", restoreScreen);
        restoreScreen();
    }
}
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
    if (command !== "sync" && command !== "sync-remote" && command !== "browse" && !target)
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
    // SftpClient hanya memakai connection.console untuk logging. Di explorer, output ke stdout akan
    // merusak tampilan, jadi peringatan diarahkan ke baris status.
    let warn = console.warn;
    const quiet = args.command === "browse";
    const logger = {
        console: { log: quiet ? () => { } : console.log, warn: (message) => warn(message) },
    };
    const client = new sftp_client_1.SftpClient(config, logger, configManager);
    const stopSignalHandling = closeOnSignal(client);
    try {
        if (args.command === "browse") {
            const remoteRoot = client.remoteRoot();
            const explorer = new explorer_1.Explorer({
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
                    await (0, diff_1.diffWithRemote)(client, localPath, options.openDiff);
                },
                open: options.openFile ?? diff_1.openFileInZed,
            });
            warn = (message) => {
                explorer.message = message;
            };
            await openStartFolder(explorer, args, configManager, remoteRoot);
            await (options.runTui ?? runExplorerTui)(explorer);
            return;
        }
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
        stopSignalHandling();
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