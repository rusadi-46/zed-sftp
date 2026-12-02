import { Client as FtpClient, FileInfo } from "basic-ftp";
import { EventEmitter } from "events";
import * as fs from "fs";
import * as path from "path";
import type { ConnectionOptions } from "tls";

type DirFilter = (filePath: string, isDirectory: boolean) => boolean;

export interface FtpConnectOptions {
	host: string;
	port?: number;
	username: string;
	password: string;
	// true = TLS eksplisit (AUTH TLS), "implicit" = TLS implisit (biasanya port 990).
	secure: boolean | "implicit";
	secureOptions?: ConnectionOptions;
	readyTimeout?: number;
}

// Adapter basic-ftp ke subset API ssh2-sftp-client yang dipakai SftpClient, supaya
// alur reconnect, context path, dan filter ignore tetap satu jalur untuk SFTP dan FTP.
export class FtpTransport extends EventEmitter {
	private ftp: FtpClient | null = null;

	constructor(private readonly createClient: (timeout?: number) => FtpClient = (timeout) => new FtpClient(timeout)) {
		super();
	}

	async connect(options: FtpConnectOptions): Promise<void> {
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

	async end(): Promise<void> {
		const ftp = this.ftp;
		this.ftp = null;
		if (ftp && !ftp.closed) {
			ftp.close();
			this.emit("end");
		}
	}

	// Kode ERR_NOT_CONNECTED dikenali SftpClient sebagai koneksi putus sehingga operasi diulang sekali.
	private connected(): FtpClient {
		if (!this.ftp || this.ftp.closed) {
			throw Object.assign(new Error("No FTP connection available"), { code: "ERR_NOT_CONNECTED" });
		}
		return this.ftp;
	}

	async mkdir(remoteDir: string): Promise<void> {
		await this.connected().ensureDir(remoteDir);
	}

	async put(localPath: string, remotePath: string): Promise<void> {
		await this.connected().uploadFrom(localPath, remotePath);
	}

	async get(remotePath: string, localPath: string): Promise<void> {
		await this.connected().downloadTo(localPath, remotePath);
	}

	async delete(remotePath: string): Promise<void> {
		await this.connected().remove(remotePath);
	}

	async list(remotePath: string): Promise<Array<{ name: string; type: "d" | "l" | "-"; size: number; modifyTime: number }>> {
		const entries = await this.connected().list(remotePath);
		return entries
			.filter((entry: FileInfo) => entry.name !== "." && entry.name !== "..")
			.map((entry: FileInfo) => ({
				name: entry.name,
				type: entry.isDirectory ? "d" : entry.isSymbolicLink ? "l" : "-",
				size: entry.size,
				// Server lama tanpa MLSD tidak mengirim waktu yang bisa diparse; 0 berarti tidak diketahui.
				modifyTime: entry.modifiedAt?.getTime() ?? 0,
			}));
	}

	async uploadDir(localDir: string, remoteDir: string, options?: { filter?: DirFilter }): Promise<void> {
		const ftp = this.connected();
		await ftp.ensureDir(remoteDir);
		for (const entry of await fs.promises.readdir(localDir, { withFileTypes: true })) {
			const source = path.join(localDir, entry.name);
			if (options?.filter && !options.filter(source, entry.isDirectory())) continue;
			const destination = path.posix.join(remoteDir, entry.name);
			if (entry.isDirectory()) {
				await this.uploadDir(source, destination, options);
			} else if (entry.isFile()) {
				await ftp.uploadFrom(source, destination);
				this.emit("upload", { source, destination });
			}
		}
	}

	async downloadDir(remoteDir: string, localDir: string, options?: { filter?: DirFilter }): Promise<void> {
		const ftp = this.connected();
		await fs.promises.mkdir(localDir, { recursive: true });
		for (const entry of await ftp.list(remoteDir)) {
			if (entry.name === "." || entry.name === "..") continue;
			// Nama dari server tidak tepercaya; separator bisa membuat file tertulis di luar localDir.
			if (/[\\/]/.test(entry.name)) throw new Error(`Unsafe remote file name in ${remoteDir}: ${entry.name}`);
			const source = path.posix.join(remoteDir, entry.name);
			if (options?.filter && !options.filter(source, entry.isDirectory)) continue;
			const destination = path.join(localDir, entry.name);
			if (entry.isDirectory) {
				await this.downloadDir(source, destination, options);
			} else if (entry.isFile) {
				await ftp.downloadTo(destination, source);
				this.emit("download", { source, destination });
			}
		}
	}
}
