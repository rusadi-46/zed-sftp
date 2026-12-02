import { createHmac } from "crypto";
import * as fs from "fs";

export type HostKeyStatus = "match" | "mismatch" | "unknown" | "revoked";

// Urutan preferensi default mengikuti OpenSSH; semuanya didukung ssh2 di Node 20+.
const DEFAULT_HOST_KEY_ALGORITHMS = [
	"ssh-ed25519",
	"ecdsa-sha2-nistp256",
	"ecdsa-sha2-nistp384",
	"ecdsa-sha2-nistp521",
	"rsa-sha2-512",
	"rsa-sha2-256",
	"ssh-rsa",
];

interface Entry {
	marker?: string;
	hosts: string;
	keyType: string;
	key: Buffer;
}

function hostToken(host: string, port: number): string {
	return port === 22 ? host : `[${host}]:${port}`;
}

function globMatches(pattern: string, value: string): boolean {
	const regex = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
	return new RegExp(`^${regex}$`, "i").test(value);
}

// Format kolom host known_hosts: daftar pola dipisah koma (boleh *, ?, !negasi) atau hash |1|salt|hash.
function hostsMatch(field: string, token: string): boolean {
	if (field.startsWith("|1|")) {
		const [, , salt, hash] = field.split("|");
		if (!salt || !hash) return false;
		return createHmac("sha1", Buffer.from(salt, "base64")).update(token).digest("base64") === hash;
	}

	let matched = false;
	for (const pattern of field.split(",")) {
		if (pattern.startsWith("!")) {
			if (globMatches(pattern.slice(1), token)) return false;
		} else if (globMatches(pattern, token)) {
			matched = true;
		}
	}
	return matched;
}

function parse(contents: string[]): Entry[] {
	const entries: Entry[] = [];
	for (const content of contents) {
		for (const raw of content.split(/\r?\n/)) {
			const line = raw.trim();
			if (!line || line.startsWith("#")) continue;
			const fields = line.split(/\s+/);
			const marker = fields[0].startsWith("@") ? fields.shift() : undefined;
			if (fields.length < 3) continue;
			entries.push({ marker, hosts: fields[0], keyType: fields[1], key: Buffer.from(fields[2], "base64") });
		}
	}
	return entries;
}

function entriesFor(contents: string[], hosts: string[], port: number): Entry[] {
	const tokens = hosts.map((host) => hostToken(host, port));
	// Entri @cert-authority memverifikasi sertifikat host, yang tidak didukung di sini.
	return parse(contents).filter(
		(entry) => entry.marker !== "@cert-authority" && tokens.some((token) => hostsMatch(entry.hosts, token)),
	);
}

export function checkHostKey(contents: string[], hosts: string[], port: number, key: Buffer): HostKeyStatus {
	const entries = entriesFor(contents, hosts, port);
	if (entries.some((entry) => entry.marker === "@revoked" && entry.key.equals(key))) return "revoked";

	const trusted = entries.filter((entry) => entry.marker === undefined);
	if (trusted.some((entry) => entry.key.equals(key))) return "match";
	return trusted.length > 0 ? "mismatch" : "unknown";
}

// Seperti OpenSSH, dahulukan jenis kunci yang sudah tercatat untuk host ini. Tanpa ini server dengan
// beberapa host key bisa menyodorkan jenis lain dan terbaca sebagai kunci yang berubah.
export function hostKeyAlgorithms(contents: string[], hosts: string[], port: number): string[] {
	const known = new Set<string>();
	for (const entry of entriesFor(contents, hosts, port)) {
		if (entry.marker !== undefined) continue;
		if (entry.keyType === "ssh-rsa") ["rsa-sha2-512", "rsa-sha2-256", "ssh-rsa"].forEach((type) => known.add(type));
		else if (DEFAULT_HOST_KEY_ALGORITHMS.includes(entry.keyType)) known.add(entry.keyType);
	}
	return [...known, ...DEFAULT_HOST_KEY_ALGORITHMS.filter((type) => !known.has(type))];
}

export function readKnownHosts(files: string[]): string[] {
	return files.flatMap((file) => {
		try {
			return [fs.readFileSync(file, "utf8")];
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
			throw error;
		}
	});
}
