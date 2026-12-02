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
exports.checkHostKey = checkHostKey;
exports.hostKeyAlgorithms = hostKeyAlgorithms;
exports.readKnownHosts = readKnownHosts;
const crypto_1 = require("crypto");
const fs = __importStar(require("fs"));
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
function hostToken(host, port) {
    return port === 22 ? host : `[${host}]:${port}`;
}
function globMatches(pattern, value) {
    const regex = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
    return new RegExp(`^${regex}$`, "i").test(value);
}
// Format kolom host known_hosts: daftar pola dipisah koma (boleh *, ?, !negasi) atau hash |1|salt|hash.
function hostsMatch(field, token) {
    if (field.startsWith("|1|")) {
        const [, , salt, hash] = field.split("|");
        if (!salt || !hash)
            return false;
        return (0, crypto_1.createHmac)("sha1", Buffer.from(salt, "base64")).update(token).digest("base64") === hash;
    }
    let matched = false;
    for (const pattern of field.split(",")) {
        if (pattern.startsWith("!")) {
            if (globMatches(pattern.slice(1), token))
                return false;
        }
        else if (globMatches(pattern, token)) {
            matched = true;
        }
    }
    return matched;
}
function parse(contents) {
    const entries = [];
    for (const content of contents) {
        for (const raw of content.split(/\r?\n/)) {
            const line = raw.trim();
            if (!line || line.startsWith("#"))
                continue;
            const fields = line.split(/\s+/);
            const marker = fields[0].startsWith("@") ? fields.shift() : undefined;
            if (fields.length < 3)
                continue;
            entries.push({ marker, hosts: fields[0], keyType: fields[1], key: Buffer.from(fields[2], "base64") });
        }
    }
    return entries;
}
function entriesFor(contents, hosts, port) {
    const tokens = hosts.map((host) => hostToken(host, port));
    // Entri @cert-authority memverifikasi sertifikat host, yang tidak didukung di sini.
    return parse(contents).filter((entry) => entry.marker !== "@cert-authority" && tokens.some((token) => hostsMatch(entry.hosts, token)));
}
function checkHostKey(contents, hosts, port, key) {
    const entries = entriesFor(contents, hosts, port);
    if (entries.some((entry) => entry.marker === "@revoked" && entry.key.equals(key)))
        return "revoked";
    const trusted = entries.filter((entry) => entry.marker === undefined);
    if (trusted.some((entry) => entry.key.equals(key)))
        return "match";
    return trusted.length > 0 ? "mismatch" : "unknown";
}
// Seperti OpenSSH, dahulukan jenis kunci yang sudah tercatat untuk host ini. Tanpa ini server dengan
// beberapa host key bisa menyodorkan jenis lain dan terbaca sebagai kunci yang berubah.
function hostKeyAlgorithms(contents, hosts, port) {
    const known = new Set();
    for (const entry of entriesFor(contents, hosts, port)) {
        if (entry.marker !== undefined)
            continue;
        if (entry.keyType === "ssh-rsa")
            ["rsa-sha2-512", "rsa-sha2-256", "ssh-rsa"].forEach((type) => known.add(type));
        else if (DEFAULT_HOST_KEY_ALGORITHMS.includes(entry.keyType))
            known.add(entry.keyType);
    }
    return [...known, ...DEFAULT_HOST_KEY_ALGORITHMS.filter((type) => !known.has(type))];
}
function readKnownHosts(files) {
    return files.flatMap((file) => {
        try {
            return [fs.readFileSync(file, "utf8")];
        }
        catch (error) {
            if (error.code === "ENOENT")
                return [];
            throw error;
        }
    });
}
//# sourceMappingURL=known-hosts.js.map