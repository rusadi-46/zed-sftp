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
exports.openFileInZed = exports.openDiffInZed = void 0;
exports.diffWithRemote = diffWithRemote;
const child_process_1 = require("child_process");
const fs = __importStar(require("fs"));
const os = __importStar(require("os"));
const path = __importStar(require("path"));
function runZed(args) {
    return new Promise((resolve, reject) => {
        (0, child_process_1.execFile)("zed", args, { timeout: 15000 }, (error) => {
            if (!error)
                return resolve();
            if (error.code === "ENOENT") {
                return reject(new Error("Zed CLI `zed` was not found on PATH; install it with `cli: install cli binary` from the command palette"));
            }
            reject(error);
        });
    });
}
// Memakai tampilan diff bawaan Zed lewat CLI `zed --diff <old> <new>`.
const openDiffInZed = (remoteCopy, localPath) => runZed(["--diff", remoteCopy, localPath]);
exports.openDiffInZed = openDiffInZed;
// Path selalu absolut (diawali "/"), jadi tidak bisa terbaca sebagai opsi CLI Zed.
const openFileInZed = (localPath) => runZed([localPath]);
exports.openFileInZed = openFileInZed;
// Salinan remote disimpan di folder sementara dengan nama file yang sama agar syntax highlighting tetap cocok.
async function diffWithRemote(client, localPath, openDiff = exports.openDiffInZed) {
    const directory = await fs.promises.mkdtemp(path.join(os.tmpdir(), "zed-sftp-remote-"));
    const remoteCopy = path.join(directory, path.basename(localPath));
    await client.downloadRemoteCopy(localPath, remoteCopy);
    await openDiff(remoteCopy, localPath);
    return remoteCopy;
}
//# sourceMappingURL=diff.js.map