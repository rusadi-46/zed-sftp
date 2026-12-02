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
exports.FtpTransport = void 0;
const basic_ftp_1 = require("basic-ftp");
const events_1 = require("events");
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
// Adapter basic-ftp ke subset API ssh2-sftp-client yang dipakai SftpClient, supaya
// alur reconnect, context path, dan filter ignore tetap satu jalur untuk SFTP dan FTP.
class FtpTransport extends events_1.EventEmitter {
    constructor(createClient = (timeout) => new basic_ftp_1.Client(timeout)) {
        super();
        this.createClient = createClient;
        this.ftp = null;
    }
    async connect(options) {
        this.ftp?.close();
        this.ftp = this.createClient(options.readyTimeout);
        await this.ftp.access({
            host: options.host,
            port: options.port ?? 21,
            user: options.username,
            password: options.password,
            secure: options.secure,
            secureOptions: options.secureOptions,
        });
    }
    async end() {
        const ftp = this.ftp;
        this.ftp = null;
        if (ftp && !ftp.closed) {
            ftp.close();
            this.emit("end");
        }
    }
    // Kode ERR_NOT_CONNECTED dikenali SftpClient sebagai koneksi putus sehingga operasi diulang sekali.
    connected() {
        if (!this.ftp || this.ftp.closed) {
            throw Object.assign(new Error("No FTP connection available"), { code: "ERR_NOT_CONNECTED" });
        }
        return this.ftp;
    }
    async mkdir(remoteDir) {
        await this.connected().ensureDir(remoteDir);
    }
    async put(localPath, remotePath) {
        await this.connected().uploadFrom(localPath, remotePath);
    }
    async get(remotePath, localPath) {
        await this.connected().downloadTo(localPath, remotePath);
    }
    async delete(remotePath) {
        await this.connected().remove(remotePath);
    }
    async list(remotePath) {
        const entries = await this.connected().list(remotePath);
        return entries
            .filter((entry) => entry.name !== "." && entry.name !== "..")
            .map((entry) => ({
            name: entry.name,
            type: entry.isDirectory ? "d" : entry.isSymbolicLink ? "l" : "-",
            size: entry.size,
            // Server lama tanpa MLSD tidak mengirim waktu yang bisa diparse; 0 berarti tidak diketahui.
            modifyTime: entry.modifiedAt?.getTime() ?? 0,
        }));
    }
    async uploadDir(localDir, remoteDir, options) {
        const ftp = this.connected();
        await ftp.ensureDir(remoteDir);
        for (const entry of await fs.promises.readdir(localDir, { withFileTypes: true })) {
            const source = path.join(localDir, entry.name);
            if (options?.filter && !options.filter(source, entry.isDirectory()))
                continue;
            const destination = path.posix.join(remoteDir, entry.name);
            if (entry.isDirectory()) {
                await this.uploadDir(source, destination, options);
            }
            else if (entry.isFile()) {
                await ftp.uploadFrom(source, destination);
                this.emit("upload", { source, destination });
            }
        }
    }
    async downloadDir(remoteDir, localDir, options) {
        const ftp = this.connected();
        await fs.promises.mkdir(localDir, { recursive: true });
        for (const entry of await ftp.list(remoteDir)) {
            if (entry.name === "." || entry.name === "..")
                continue;
            // Nama dari server tidak tepercaya; separator bisa membuat file tertulis di luar localDir.
            if (/[\\/]/.test(entry.name))
                throw new Error(`Unsafe remote file name in ${remoteDir}: ${entry.name}`);
            const source = path.posix.join(remoteDir, entry.name);
            if (options?.filter && !options.filter(source, entry.isDirectory))
                continue;
            const destination = path.join(localDir, entry.name);
            if (entry.isDirectory) {
                await this.downloadDir(source, destination, options);
            }
            else if (entry.isFile) {
                await ftp.downloadTo(destination, source);
                this.emit("download", { source, destination });
            }
        }
    }
}
exports.FtpTransport = FtpTransport;
//# sourceMappingURL=ftp-transport.js.map