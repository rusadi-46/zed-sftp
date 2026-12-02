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
exports.Explorer = exports.HELP = void 0;
const path = __importStar(require("path"));
// Nama datang dari server dan tidak tepercaya; separator atau ".." bisa memetakan ke luar folder lokal.
const isSafeName = (name) => name !== "" && name !== "." && name !== ".." && !/[\\/]/.test(name);
function formatSize(bytes) {
    if (bytes < 1024)
        return `${bytes} B`;
    const units = ["KB", "MB", "GB", "TB"];
    let value = bytes / 1024;
    let unit = 0;
    while (value >= 1024 && unit < units.length - 1) {
        value /= 1024;
        unit += 1;
    }
    return `${value.toFixed(1)} ${units[unit]}`;
}
function formatTime(ms) {
    if (!ms)
        return "";
    const date = new Date(ms);
    const pad = (value) => String(value).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
exports.HELP = "↑↓/jk move  Enter open  ←/h back  d diff  D download  u upload  x delete  r refresh  q quit";
class Explorer {
    constructor(deps, startDir) {
        this.deps = deps;
        this.rows = [];
        this.selected = 0;
        this.message = "";
        this.busy = false;
        this.done = false;
        this.cwd = startDir ?? deps.remoteRoot;
    }
    async load(dir = this.cwd, keepSelection = false) {
        const entries = await this.deps.list(dir);
        const safe = entries.filter((entry) => isSafeName(entry.name));
        const rows = safe
            .map((entry) => ({
            name: entry.name,
            kind: entry.type === "d" ? "dir" : entry.type === "l" ? "link" : "file",
            size: entry.size,
            modifyTime: entry.modifyTime,
        }))
            .sort((a, b) => Number(b.kind === "dir") - Number(a.kind === "dir") || a.name.localeCompare(b.name));
        if (dir !== this.deps.remoteRoot)
            rows.unshift({ name: "..", kind: "parent", size: 0, modifyTime: 0 });
        const previous = this.rows[this.selected]?.name;
        this.cwd = dir;
        this.rows = rows;
        this.selected = keepSelection ? Math.max(0, rows.findIndex((row) => row.name === previous)) : 0;
        const skipped = entries.length - safe.length;
        this.message = skipped > 0 ? `Hidden ${skipped} entries with unsafe names` : "";
    }
    localPathFor(row) {
        const remotePath = path.posix.join(this.cwd, row.name);
        const relative = path.posix.relative(this.deps.remoteRoot, remotePath);
        return relative ? path.join(this.deps.localRoot, ...relative.split("/")) : this.deps.localRoot;
    }
    async handleKey(key) {
        if (key.ctrl && key.name === "c") {
            this.done = true;
            return;
        }
        if (this.busy)
            return;
        if (this.pending) {
            const pending = this.pending;
            this.pending = undefined;
            // pending.run sudah dibungkus this.run sehingga status busy dan pesan diatur di sana.
            if (key.sequence === "y" || key.sequence === "Y")
                await pending.run();
            else
                this.message = "Cancelled";
            return;
        }
        const row = this.rows[this.selected];
        switch (key.sequence) {
            case "j":
                return this.move(1);
            case "k":
                return this.move(-1);
            case "l":
                return this.open(row);
            case "h":
                return this.goParent();
            case "q":
                this.done = true;
                return;
            case "r":
                return this.run("Refreshing", () => this.load(this.cwd, true));
            case "d":
                return this.diff(row);
            case "D":
                return this.download(row, false);
            case "u":
                return this.upload(row);
            case "x":
                return this.delete(row);
        }
        switch (key.name) {
            case "down":
                return this.move(1);
            case "up":
                return this.move(-1);
            case "pagedown":
                return this.move(10);
            case "pageup":
                return this.move(-10);
            case "home":
                return this.move(-this.rows.length);
            case "end":
                return this.move(this.rows.length);
            case "return":
            case "right":
                return this.open(row);
            case "left":
            case "backspace":
                return this.goParent();
            case "escape":
                this.done = true;
                return;
        }
    }
    render(width, height) {
        const fit = (text) => (text.length > width ? text.slice(0, Math.max(0, width - 1)) + "…" : text);
        const rule = "─".repeat(Math.max(0, width));
        const listHeight = Math.max(1, height - 5);
        const start = Math.min(Math.max(0, this.selected - listHeight + 1), Math.max(0, this.rows.length - listHeight));
        const lines = [fit(`${this.deps.title}  ${this.cwd}`), rule];
        const visible = this.rows.slice(start, start + listHeight);
        if (visible.length === 0)
            lines.push("  (empty)");
        visible.forEach((row, offset) => {
            const index = start + offset;
            const label = row.kind === "dir" || row.kind === "parent" ? `${row.name}/` : row.kind === "link" ? `${row.name}@` : row.name;
            const ignored = row.kind !== "parent" && this.deps.isIgnored(this.localPathFor(row)) ? "  (ignored)" : "";
            const details = row.kind === "file" || row.kind === "link"
                ? `${formatSize(row.size).padStart(9)}  ${formatTime(row.modifyTime).padEnd(16)}`
                : row.kind === "dir" ? "dir".padStart(9) + " ".repeat(18) : "";
            const left = `${index === this.selected ? ">" : " "} ${label}${ignored}`;
            const gap = Math.max(2, width - left.length - details.length);
            const line = fit(`${left}${" ".repeat(gap)}${details}`);
            lines.push(index === this.selected ? `\x1b[7m${line.padEnd(width)}\x1b[0m` : line);
        });
        while (lines.length < listHeight + 2)
            lines.push("");
        lines.push(rule, fit(exports.HELP), fit(this.pending ? `${this.pending.question} [y/N]` : this.busy ? `${this.message}…` : this.message));
        return lines;
    }
    move(delta) {
        this.selected = Math.min(Math.max(0, this.selected + delta), Math.max(0, this.rows.length - 1));
    }
    async run(label, operation, success) {
        this.busy = true;
        this.message = label;
        try {
            await operation();
            this.message = success ?? "";
        }
        catch (error) {
            this.message = `Error: ${error instanceof Error ? error.message : String(error)}`;
        }
        finally {
            this.busy = false;
        }
    }
    confirm(question, operation) {
        this.pending = { question, run: operation };
    }
    async goParent() {
        if (this.cwd === this.deps.remoteRoot)
            return;
        const child = path.posix.basename(this.cwd);
        await this.run("Loading", () => this.load(path.posix.dirname(this.cwd)));
        this.selected = Math.max(0, this.rows.findIndex((row) => row.name === child));
    }
    refuseIgnored(row) {
        if (!this.deps.isIgnored(this.localPathFor(row)))
            return false;
        this.message = `${row.name} is ignored by sftp.json`;
        return true;
    }
    async open(row) {
        if (!row)
            return;
        if (row.kind === "parent")
            return this.goParent();
        if (row.kind === "dir")
            return this.run("Loading", () => this.load(path.posix.join(this.cwd, row.name)));
        if (row.kind === "link") {
            // Symlink remote bisa menunjuk ke folder; coba buka sebagai folder dulu.
            const target = path.posix.join(this.cwd, row.name);
            try {
                this.busy = true;
                await this.load(target);
                return;
            }
            catch {
                // Bukan folder: perlakukan sebagai file biasa di bawah.
            }
            finally {
                this.busy = false;
            }
        }
        if (this.refuseIgnored(row))
            return;
        const localPath = this.localPathFor(row);
        const openFile = async () => {
            await this.deps.download(localPath, false);
            await this.deps.open(localPath);
        };
        if (this.deps.localExists(localPath)) {
            this.confirm(`Overwrite local ${row.name} with the remote copy and open it?`, () => this.run(`Downloading ${row.name}`, openFile, `Opened ${row.name}`));
        }
        else {
            await this.run(`Downloading ${row.name}`, openFile, `Opened ${row.name}`);
        }
    }
    async download(row, open) {
        if (!row || row.kind === "parent" || this.refuseIgnored(row))
            return;
        const localPath = this.localPathFor(row);
        const isDirectory = row.kind === "dir";
        const operation = () => this.run(`Downloading ${row.name}`, async () => {
            await this.deps.download(localPath, isDirectory);
            if (open)
                await this.deps.open(localPath);
        }, `Downloaded ${row.name}`);
        if (isDirectory || this.deps.localExists(localPath)) {
            this.confirm(`Download ${row.name}${isDirectory ? "/" : ""} and overwrite local files?`, operation);
        }
        else {
            await operation();
        }
    }
    async upload(row) {
        if (!row || row.kind === "parent" || this.refuseIgnored(row))
            return;
        const localPath = this.localPathFor(row);
        if (!this.deps.localExists(localPath)) {
            this.message = `No local copy of ${row.name} to upload`;
            return;
        }
        await this.run(`Uploading ${row.name}`, () => this.deps.upload(localPath, row.kind === "dir"), `Uploaded ${row.name}`);
    }
    async diff(row) {
        if (!row || row.kind === "parent")
            return;
        if (row.kind === "dir") {
            this.message = "Diff works on files only";
            return;
        }
        const localPath = this.localPathFor(row);
        if (!this.deps.localExists(localPath)) {
            this.message = `No local copy of ${row.name} to compare`;
            return;
        }
        await this.run(`Comparing ${row.name}`, () => this.deps.diff(localPath), `Opened diff for ${row.name}`);
    }
    async delete(row) {
        if (!row || row.kind === "parent" || this.refuseIgnored(row))
            return;
        if (row.kind === "dir") {
            this.message = "Deleting folders is not supported";
            return;
        }
        this.confirm(`Delete ${row.name} from the server? The local file is kept.`, () => this.run(`Deleting ${row.name}`, async () => {
            await this.deps.deleteRemote(this.localPathFor(row));
            await this.load(this.cwd, true);
        }, `Deleted ${row.name}`));
    }
}
exports.Explorer = Explorer;
//# sourceMappingURL=explorer.js.map