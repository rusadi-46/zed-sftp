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
exports.startWatcher = startWatcher;
const chokidar_1 = require("chokidar");
const path = __importStar(require("path"));
const minimatch_1 = require("minimatch");
function startWatcher(options) {
    const matches = (filePath) => (0, minimatch_1.minimatch)(path.relative(options.root, filePath).split(path.sep).join("/"), options.files, { dot: true });
    const watcher = (0, chokidar_1.watch)(options.root, {
        ignoreInitial: true,
        // Jangan masuk ke folder lewat symlink; upload untuk tautan ke luar context ditolak SftpClient.
        followSymlinks: false,
        ignored: (filePath, stats) => filePath !== options.root && (options.shouldIgnore(filePath) || (stats?.isFile() === true && !matches(filePath))),
        awaitWriteFinish: { stabilityThreshold: options.stabilityMs ?? 300, pollInterval: 50 },
    });
    const handle = (operation, label) => (filePath) => {
        operation(filePath).catch((error) => options.onError(`Watcher failed to ${label} ${filePath}: ${error}`));
    };
    if (options.autoUpload) {
        const upload = handle(options.upload, "upload");
        const onChange = (filePath) => {
            if (!options.skipUpload(filePath))
                upload(filePath);
        };
        watcher.on("add", onChange);
        watcher.on("change", onChange);
    }
    if (options.autoDelete) {
        watcher.on("unlink", handle(options.deleteRemote, "delete remote copy of"));
    }
    watcher.on("error", (error) => options.onError(`Watcher error: ${error}`));
    return watcher;
}
//# sourceMappingURL=watcher.js.map