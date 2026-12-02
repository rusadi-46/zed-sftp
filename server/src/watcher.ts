import { watch, FSWatcher } from "chokidar";
import * as path from "path";
import { minimatch } from "minimatch";

export interface WatcherOptions {
	root: string;
	// Glob relatif terhadap root, mis. "**/*" atau "**/*.{php,css}".
	files: string;
	autoUpload: boolean;
	autoDelete: boolean;
	shouldIgnore: (filePath: string) => boolean;
	// File yang sudah diunggah lewat upload-on-save dilewati agar tidak terkirim dua kali.
	skipUpload: (filePath: string) => boolean;
	upload: (filePath: string) => Promise<void>;
	deleteRemote: (filePath: string) => Promise<void>;
	onError: (message: string) => void;
	// Jeda agar file yang masih ditulis tidak terkirim setengah jadi.
	stabilityMs?: number;
}

export function startWatcher(options: WatcherOptions): FSWatcher {
	const matches = (filePath: string) =>
		minimatch(path.relative(options.root, filePath).split(path.sep).join("/"), options.files, { dot: true });

	const watcher = watch(options.root, {
		ignoreInitial: true,
		// Jangan masuk ke folder lewat symlink; upload untuk tautan ke luar context ditolak SftpClient.
		followSymlinks: false,
		ignored: (filePath, stats) =>
			filePath !== options.root && (options.shouldIgnore(filePath) || (stats?.isFile() === true && !matches(filePath))),
		awaitWriteFinish: { stabilityThreshold: options.stabilityMs ?? 300, pollInterval: 50 },
	});

	const handle = (operation: (filePath: string) => Promise<void>, label: string) => (filePath: string) => {
		operation(filePath).catch((error) => options.onError(`Watcher failed to ${label} ${filePath}: ${error}`));
	};

	if (options.autoUpload) {
		const upload = handle(options.upload, "upload");
		const onChange = (filePath: string) => {
			if (!options.skipUpload(filePath)) upload(filePath);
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
