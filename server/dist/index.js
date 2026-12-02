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
const node_1 = require("vscode-languageserver/node");
const vscode_languageserver_textdocument_1 = require("vscode-languageserver-textdocument");
const path = __importStar(require("path"));
const sftp_client_1 = require("./sftp-client");
const config_1 = require("./config");
const commands_1 = require("./commands");
const workspace_1 = require("./workspace");
const diff_1 = require("./diff");
const watcher_1 = require("./watcher");
const url_1 = require("url");
// Add error handlers
process.on("uncaughtException", (error) => {
    console.error("Uncaught Exception:", error);
    process.exit(1);
});
process.on("unhandledRejection", (reason, promise) => {
    console.error("Unhandled Rejection at:", promise, "reason:", reason);
});
// Create a connection for the server
const connection = (0, node_1.createConnection)(node_1.ProposedFeatures.all);
// Create a simple text document manager
const documents = new node_1.TextDocuments(vscode_languageserver_textdocument_1.TextDocument);
let workspaceFolder;
let configManager;
let sftpClient;
let selectedProfile;
let watcher;
// Keep the active connection and path mappings stable for the duration of a transfer.
let pending = Promise.resolve();
function inOrder(operation) {
    const result = pending.then(operation);
    pending = result.then(() => { }, () => { });
    return result;
}
async function loadSftpClient() {
    if (!configManager) {
        return null;
    }
    const config = await configManager.loadConfig(selectedProfile);
    if (!config) {
        return null;
    }
    if (!sftpClient) {
        sftpClient = new sftp_client_1.SftpClient(config, connection, configManager);
    }
    else {
        await sftpClient.updateConfig(config);
    }
    return { config, client: sftpClient };
}
async function restartWatcher(config) {
    await watcher?.close();
    watcher = undefined;
    const options = config.watcher;
    if (!configManager || !options || (!options.autoUpload && !options.autoDelete))
        return;
    const manager = configManager;
    const withClient = (operation) => inOrder(async () => {
        const loaded = await loadSftpClient();
        if (loaded)
            await operation(loaded.client);
    });
    watcher = (0, watcher_1.startWatcher)({
        root: manager.getContextPath(),
        files: options.files ?? "**/*",
        autoUpload: options.autoUpload === true,
        autoDelete: options.autoDelete === true,
        shouldIgnore: (filePath) => manager.shouldIgnore(filePath),
        skipUpload: (filePath) => config.uploadOnSave === true && documents.get((0, url_1.pathToFileURL)(filePath).href) !== undefined,
        upload: (filePath) => withClient((client) => client.uploadFile(filePath)),
        deleteRemote: (filePath) => withClient((client) => client.deleteRemote(filePath)),
        onError: (message) => {
            connection.console.error(message);
            connection.window.showErrorMessage(message);
        },
    });
    connection.console.log(`Watching ${manager.getContextPath()} for changes made outside Zed`);
}
connection.onShutdown(async () => {
    await watcher?.close();
});
connection.onInitialize((params) => {
    workspaceFolder = (0, workspace_1.getWorkspaceFolder)(params);
    const result = {
        capabilities: {
            textDocumentSync: {
                openClose: true,
                change: node_1.TextDocumentSyncKind.Full,
                save: {
                    includeText: false,
                },
            },
            codeActionProvider: true,
            executeCommandProvider: {
                commands: [...commands_1.SFTP_COMMANDS],
            },
        },
    };
    return result;
});
connection.onInitialized(async () => {
    connection.console.log("SFTP Language Server initialized");
    if (workspaceFolder) {
        try {
            configManager = new config_1.ConfigManager(workspaceFolder);
            const loaded = await loadSftpClient();
            if (loaded) {
                const { config } = loaded;
                connection.console.log(`SFTP config loaded for ${config.host}`);
                // Log context path if set
                if (config.context) {
                    connection.console.log(`Context path: ${config.context} -> ${configManager.getContextPath()}`);
                }
                if (config.uploadOnSave) {
                    connection.console.log("Upload on save is enabled");
                }
                await restartWatcher(config);
            }
            else {
                connection.console.warn("No SFTP config found");
            }
        }
        catch (error) {
            connection.console.error(`Failed to initialize SFTP: ${error}`);
        }
    }
    else {
        connection.console.error("SFTP requires a local workspace folder, but Zed did not provide one");
    }
});
// Handle document save
documents.onDidSave(event => inOrder(async () => {
    if (!configManager) {
        return;
    }
    try {
        const loaded = await loadSftpClient();
        if (!loaded || !loaded.config?.uploadOnSave) {
            return;
        }
        const filePath = (0, workspace_1.fileUriToPath)(event.document.uri);
        if (!configManager.isInContext(filePath)) {
            connection.console.log(`File is outside context path: ${filePath}`);
            return;
        }
        if (configManager.shouldIgnore(filePath)) {
            connection.console.log(`Ignoring file: ${filePath}`);
            return;
        }
        connection.console.log(`Uploading file on save: ${filePath}`);
        await loaded.client.uploadFile(filePath);
        connection.window.showInformationMessage(`Uploaded: ${path.basename(filePath)}`);
    }
    catch (error) {
        connection.console.error(`Failed to upload file: ${error}`);
        connection.window.showErrorMessage(`Failed to upload: ${error}`);
    }
}));
connection.onCodeAction((params) => inOrder(async () => {
    if (!configManager) {
        return [];
    }
    try {
        const filePath = (0, workspace_1.fileUriToPath)(params.textDocument.uri);
        const relative = path.relative(workspaceFolder, filePath);
        if (relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative))
            return [];
        const menuConfig = new config_1.ConfigManager(workspaceFolder);
        let config;
        try {
            config = await menuConfig.loadConfig(selectedProfile);
        }
        catch (error) {
            if (!selectedProfile)
                throw error;
            // A deleted or invalid active profile must never redirect a transfer.
            const fallback = await menuConfig.loadConfig();
            if (!fallback)
                return [];
            return [{
                    title: `SFTP: Restore ${fallback.defaultProfile ?? "base configuration"}`,
                    command: "sftp.switchProfile",
                    arguments: [null],
                }];
        }
        if (!config)
            return [];
        const switches = (0, commands_1.profileActions)(Object.keys(config.profiles ?? {}), selectedProfile ?? config.defaultProfile);
        if (!menuConfig.isInContext(filePath) || menuConfig.shouldIgnore(filePath))
            return switches;
        return [...(0, commands_1.createSftpCodeActions)(filePath), ...switches];
    }
    catch (error) {
        connection.console.warn(`Cannot provide SFTP actions: ${error}`);
        return [];
    }
}));
// Perintah yang menimpa file lokal atau menghapus file remote minta konfirmasi dulu. Ini sengaja
// di luar inOrder: menunggu jawaban pengguna tidak boleh menahan upload-on-save yang mengantre.
async function confirmCommand(params) {
    let question;
    let action;
    try {
        const name = () => path.basename((0, workspace_1.commandArgumentToPath)(params.arguments?.[0]));
        switch (params.command) {
            case "sftp.download":
                [question, action] = [`Download file "${name()}" from the server? Local changes will be overwritten.`, "Download"];
                break;
            case "sftp.downloadFolder":
                [question, action] = [`Download folder "${name()}" from the server? Local changes will be overwritten.`, "Download"];
                break;
            case "sftp.syncRemote":
                [question, action] = ["Download all remote files into this workspace? Local changes will be overwritten.", "Download"];
                break;
            case "sftp.deleteRemote":
                [question, action] = [`Delete "${name()}" from the server? The local file is kept. This cannot be undone.`, "Delete"];
                break;
            default:
                return true;
        }
    }
    catch {
        // Argumen tidak valid tetap diteruskan agar runCommand melaporkan error-nya.
        return true;
    }
    const choice = await connection.window.showWarningMessage(question, { title: action }, { title: "Cancel" });
    return choice?.title === action;
}
// Transfer folder bisa lama; progres tampil di status bar Zed lewat $/progress.
async function withProgress(title, client, operation) {
    const progress = await connection.window.createWorkDoneProgress();
    progress.begin(title);
    let count = 0;
    const stop = client.onTransfer(({ source }) => {
        count += 1;
        progress.report(`${count} files: ${path.basename(source)}`);
    });
    try {
        await operation();
    }
    finally {
        stop();
        progress.done();
    }
}
connection.onExecuteCommand(async (params) => {
    if (!(await confirmCommand(params)))
        return;
    return inOrder(() => runCommand(params));
});
async function runCommand(params) {
    if (!configManager) {
        connection.window.showErrorMessage("SFTP not configured");
        return;
    }
    try {
        if (params.command === "sftp.switchProfile") {
            const name = params.arguments?.[0];
            if (name !== null && (typeof name !== "string" || !name))
                throw new Error("Expected a profile name");
            const config = await configManager.loadConfig(name ?? undefined);
            if (!config)
                throw new Error("SFTP not configured");
            selectedProfile = name ?? undefined;
            await restartWatcher(config);
            connection.window.showInformationMessage(`Active SFTP profile: ${selectedProfile ?? config.defaultProfile ?? "base configuration"}`);
            return;
        }
        const loaded = await loadSftpClient();
        if (!loaded) {
            connection.window.showErrorMessage("SFTP not configured");
            return;
        }
        const client = loaded.client;
        switch (params.command) {
            case "sftp.upload":
                const uploadPath = (0, workspace_1.commandArgumentToPath)(params.arguments?.[0]);
                await client.uploadFile(uploadPath);
                connection.window.showInformationMessage(`Uploaded: ${path.basename(uploadPath)}`);
                break;
            case "sftp.download":
                const downloadPath = (0, workspace_1.commandArgumentToPath)(params.arguments?.[0]);
                await client.downloadFile(downloadPath);
                connection.window.showInformationMessage(`Downloaded: ${path.basename(downloadPath)}`);
                break;
            case "sftp.sync":
                await withProgress("SFTP: Syncing to remote", client, () => client.syncFolder());
                connection.window.showInformationMessage("Sync completed");
                break;
            case "sftp.syncRemote":
                await withProgress("SFTP: Syncing from remote", client, () => client.syncRemoteToLocal());
                connection.window.showInformationMessage("Sync from remote completed");
                break;
            case "sftp.deleteRemote":
                const deletePath = (0, workspace_1.commandArgumentToPath)(params.arguments?.[0]);
                await client.deleteRemote(deletePath);
                connection.window.showInformationMessage(`Deleted from server: ${path.basename(deletePath)}`);
                break;
            case "sftp.uploadFolder":
                const uploadFolderPath = (0, workspace_1.commandArgumentToPath)(params.arguments?.[0]);
                await withProgress("SFTP: Uploading folder", client, () => client.uploadFolder(uploadFolderPath));
                connection.window.showInformationMessage(`Uploaded folder: ${path.basename(uploadFolderPath)}`);
                break;
            case "sftp.downloadFolder":
                const downloadFolderPath = (0, workspace_1.commandArgumentToPath)(params.arguments?.[0]);
                await withProgress("SFTP: Downloading folder", client, () => client.downloadFolder(downloadFolderPath));
                connection.window.showInformationMessage(`Downloaded folder: ${path.basename(downloadFolderPath)}`);
                break;
            case "sftp.diff":
                await (0, diff_1.diffWithRemote)(client, (0, workspace_1.commandArgumentToPath)(params.arguments?.[0]));
                break;
            case "sftp.reconnect":
                await client.reconnect();
                connection.window.showInformationMessage("SFTP connection restored");
                break;
            default:
                connection.window.showErrorMessage(`Unknown command: ${params.command}`);
        }
    }
    catch (error) {
        connection.console.error(`Command failed: ${error}`);
        connection.window.showErrorMessage(`Command failed: ${error}`);
    }
}
// Make the text document manager listen on the connection
documents.listen(connection);
// Listen on the connection
connection.listen();
//# sourceMappingURL=index.js.map