import { execFile } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import type { SftpClient } from "./sftp-client";

export type OpenDiff = (remoteCopy: string, localPath: string) => Promise<void>;

function runZed(args: string[]): Promise<void> {
	return new Promise((resolve, reject) => {
		execFile("zed", args, { timeout: 15000 }, (error) => {
			if (!error) return resolve();
			if ((error as NodeJS.ErrnoException).code === "ENOENT") {
				return reject(new Error("Zed CLI `zed` was not found on PATH; install it with `cli: install cli binary` from the command palette"));
			}
			reject(error);
		});
	});
}

// Memakai tampilan diff bawaan Zed lewat CLI `zed --diff <old> <new>`.
export const openDiffInZed: OpenDiff = (remoteCopy, localPath) => runZed(["--diff", remoteCopy, localPath]);

// Path selalu absolut (diawali "/"), jadi tidak bisa terbaca sebagai opsi CLI Zed.
export const openFileInZed = (localPath: string): Promise<void> => runZed([localPath]);

// Salinan remote disimpan di folder sementara dengan nama file yang sama agar syntax highlighting tetap cocok.
export async function diffWithRemote(client: SftpClient, localPath: string, openDiff: OpenDiff = openDiffInZed): Promise<string> {
	const directory = await fs.promises.mkdtemp(path.join(os.tmpdir(), "zed-sftp-remote-"));
	const remoteCopy = path.join(directory, path.basename(localPath));
	await client.downloadRemoteCopy(localPath, remoteCopy);
	await openDiff(remoteCopy, localPath);
	return remoteCopy;
}
