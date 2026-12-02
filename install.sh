#!/usr/bin/env bash
# Memasang SFTP File Sync untuk Zed ke lokasi tetap agar tidak bergantung pada folder clone repo.
#
#   ./install.sh              pasang atau perbarui
#   ./install.sh --no-keymap  pasang tanpa shortcut keyboard
#   ./install.sh --uninstall  hapus semua yang dipasang
#
# Lokasi (bisa diubah lewat environment):
#   ZED_SFTP_HOME  default ${XDG_DATA_HOME:-~/.local/share}/zed-sftp  (server + source extension)
#   ZED_SFTP_BIN   default ~/.local/bin                                (zed-sftp, zed-sftp-server)
#   ZED_CONFIG_DIR default ${XDG_CONFIG_HOME:-~/.config}/zed           (tasks.json, keymap.json)
#   ZED_DATA_DIR   default ~/.local/share/zed (Linux), ~/Library/Application Support/Zed (macOS)
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INSTALL_HOME="${ZED_SFTP_HOME:-${XDG_DATA_HOME:-$HOME/.local/share}/zed-sftp}"
BIN_DIR="${ZED_SFTP_BIN:-$HOME/.local/bin}"
ZED_CONFIG_DIR="${ZED_CONFIG_DIR:-${XDG_CONFIG_HOME:-$HOME/.config}/zed}"
TASKS_FILE="$ZED_CONFIG_DIR/tasks.json"
KEYMAP_FILE="$ZED_CONFIG_DIR/keymap.json"
TASK_LABELS='["SFTP: Upload File","SFTP: Download File","SFTP: Diff File with Remote","SFTP: Delete Remote File","SFTP: Upload Current Folder","SFTP: Download Current Folder","SFTP: Sync Workspace","SFTP: Sync Remote to Workspace","SFTP: Browse Remote"]'

# Lokasi data Zed, tempat Zed mencatat extension yang terpasang.
if [ "$(uname -s)" = Darwin ]; then
	ZED_DATA_DIR="${ZED_DATA_DIR:-$HOME/Library/Application Support/Zed}"
else
	ZED_DATA_DIR="${ZED_DATA_DIR:-${XDG_DATA_HOME:-$HOME/.local/share}/zed}"
fi
EXTENSION_ID="sftp-file-sync-lsp"

die() { echo "error: $*" >&2; exit 1; }
need() { command -v "$1" >/dev/null 2>&1 || die "$1 tidak ditemukan. $2"; }

# Menggabungkan atau menghapus task SFTP di tasks.json tanpa menyentuh task lain.
# Mode "add" butuh parser JSONC dari server yang sudah terpasang.
update_tasks() {
	local mode="$1"
	[ "$mode" = remove ] && [ ! -f "$TASKS_FILE" ] && return 0
	mkdir -p "$ZED_CONFIG_DIR"
	node - "$mode" "$TASKS_FILE" "$BIN_DIR/zed-sftp" "$INSTALL_HOME/server/dist/config.js" "$TASK_LABELS" <<'NODE'
const fs = require("fs");
const [mode, file, cli, configModule, labelsJson] = process.argv.slice(2);
const labels = JSON.parse(labelsJson);
let tasks = [];
if (fs.existsSync(file)) {
	const raw = fs.readFileSync(file, "utf8");
	if (raw.trim()) {
		tasks = fs.existsSync(configModule) ? require(configModule).parseJsonc(raw) : JSON.parse(raw);
		if (!Array.isArray(tasks)) throw new Error(`${file} bukan array task`);
	}
	fs.copyFileSync(file, `${file}.bak`);
}
tasks = tasks.filter(task => !labels.includes(task?.label));
if (mode === "add") {
	const q = s => `"${s.replace(/(["\\$`])/g, "\\$1")}"`;
	const specs = [
		["upload", "$ZED_FILE"], ["download", "$ZED_FILE"], ["diff", "$ZED_FILE"], ["delete-remote", "$ZED_FILE"],
		["upload-folder", "$ZED_DIRNAME"], ["download-folder", "$ZED_DIRNAME"], ["sync", null], ["sync-remote", null],
		// Tanpa $ZED_FILE agar explorer tetap bisa dibuka saat belum ada file yang aktif.
		["browse", null],
	];
	specs.forEach(([command, target], i) => tasks.push({
		label: labels[i],
		command: `${q(cli)} ${command} "$ZED_WORKTREE_ROOT"${target ? ` "${target}"` : ""}`,
		use_new_terminal: false,
		allow_concurrent_runs: false,
		// Perintah yang menunggu jawaban y/N di terminal task perlu terminal yang difokuskan.
		reveal: ["download", "download-folder", "delete-remote", "sync-remote", "browse"].includes(command) ? "always" : "no_focus",
		hide: "on_success",
		tags: ["sftp"],
	}));
}
fs.writeFileSync(file, JSON.stringify(tasks, null, 2) + "\n");
NODE
}

# Shortcut memanggil task lewat task::Spawn. Context "Editor" dipakai karena $ZED_FILE selalu
# menunjuk editor aktif, bukan file yang dipilih di project panel.
# Tombol yang sudah dipakai binding lain milik pengguna tidak ditimpa.
update_keymap() {
	local mode="$1"
	[ "$mode" = remove ] && [ ! -f "$KEYMAP_FILE" ] && return 0
	mkdir -p "$ZED_CONFIG_DIR"
	node - "$mode" "$KEYMAP_FILE" "$INSTALL_HOME/server/dist/config.js" <<'NODE'
const fs = require("fs");
const [mode, file, configModule] = process.argv.slice(2);
// Ctrl+Alt+D dipakai GNOME/Ubuntu untuk "show desktop", jadi download memakai Ctrl+Alt+Shift+D.
// Binding lama milik installer dihapus di atas, sehingga instalasi ulang ikut memindahkannya.
const wanted = { "ctrl-alt-u": "SFTP: Upload File", "ctrl-alt-shift-d": "SFTP: Download File" };
const isOurs = action => Array.isArray(action) && action[0] === "task::Spawn" && /^SFTP: /.test(action[1]?.task_name ?? "");
let keymap = [];
if (fs.existsSync(file)) {
	const raw = fs.readFileSync(file, "utf8");
	if (raw.trim()) {
		keymap = fs.existsSync(configModule) ? require(configModule).parseJsonc(raw) : JSON.parse(raw);
		if (!Array.isArray(keymap)) throw new Error(`${file} bukan array keymap`);
	}
	fs.copyFileSync(file, `${file}.bak`);
}
keymap = keymap.filter(entry => {
	if (!entry?.bindings) return true;
	for (const [key, action] of Object.entries(entry.bindings)) if (isOurs(action)) delete entry.bindings[key];
	return Object.keys(entry.bindings).length > 0;
});
if (mode === "add") {
	const taken = new Set(keymap.flatMap(entry => Object.keys(entry?.bindings ?? {})));
	const bindings = {};
	for (const [key, task] of Object.entries(wanted)) {
		if (taken.has(key)) console.warn(`peringatan: ${key} sudah dipakai di ${file}, shortcut untuk "${task}" dilewati`);
		else bindings[key] = ["task::Spawn", { task_name: task }];
	}
	if (Object.keys(bindings).length) keymap.push({ context: "Editor", bindings });
}
fs.writeFileSync(file, JSON.stringify(keymap, null, 2) + "\n");
NODE
}

# Dev extension dicatat Zed sebagai symlink ke folder source; versi marketplace berupa folder biasa.
# Keduanya memakai ID yang sama, jadi instalasi lama harus dilepas sebelum memasang dari $INSTALL_HOME.
next_steps_for_existing_extension() {
	local installed="$ZED_DATA_DIR/extensions/installed/$EXTENSION_ID"
	local target="$INSTALL_HOME/extension"
	if [ -L "$installed" ]; then
		local current
		current="$(readlink "$installed")"
		if [ "$(cd "$current" 2>/dev/null && pwd -P)" = "$(cd "$target" && pwd -P)" ]; then
			echo "  Extension sudah terpasang dari $target."
			echo "  1. Extensions (Ctrl+Shift+X) > SFTP File Sync > Rebuild."
			echo "  2. Restart Zed."
			return
		fi
		echo "  Extension masih terpasang sebagai dev extension dari: $current"
		echo "  1. Extensions (Ctrl+Shift+X) > SFTP File Sync > Uninstall."
	elif [ -d "$installed" ]; then
		echo "  Extension masih terpasang dari marketplace."
		echo "  1. Extensions (Ctrl+Shift+X) > SFTP File Sync > Uninstall."
	else
		echo "  1. Buka Extensions (Ctrl+Shift+X)."
	fi
	echo "  2. Klik \"Install Dev Extension\" dan pilih:"
	echo "       $target"
	echo "  3. Restart Zed."
}

# Installer menghapus isi INSTALL_HOME dengan rm -rf, jadi ZED_SFTP_HOME yang keliru (mis. $HOME)
# bisa menghapus data pengguna. Hanya folder kosong atau folder bertanda instalasi yang boleh dipakai.
INSTALL_MARKER=".zed-sftp-install"
assert_install_home() {
	case "$INSTALL_HOME" in
		/*) ;;
		*) die "ZED_SFTP_HOME harus path absolut: $INSTALL_HOME" ;;
	esac
	local resolved home_resolved
	resolved="$(cd "$INSTALL_HOME" 2>/dev/null && pwd -P || printf '%s' "$INSTALL_HOME")"
	home_resolved="$(cd "$HOME" && pwd -P)"
	if [ "$resolved" = / ] || [ "$resolved" = "$home_resolved" ]; then
		die "ZED_SFTP_HOME tidak boleh / atau \$HOME: $INSTALL_HOME"
	fi
	if [ -d "$INSTALL_HOME" ] && [ -n "$(ls -A "$INSTALL_HOME")" ] && [ ! -f "$INSTALL_HOME/$INSTALL_MARKER" ] \
		&& [ ! -f "$INSTALL_HOME/server/dist/cli.js" ]; then
		die "$INSTALL_HOME berisi file lain dan bukan folder instalasi SFTP File Sync; pilih ZED_SFTP_HOME lain."
	fi
}

uninstall() {
	assert_install_home
	need node "Dibutuhkan untuk merapikan tasks.json dan keymap.json."
	update_tasks remove
	update_keymap remove
	rm -f "$BIN_DIR/zed-sftp" "$BIN_DIR/zed-sftp-server"
	rm -rf "$INSTALL_HOME"
	echo "SFTP File Sync dihapus dari $INSTALL_HOME dan $BIN_DIR."
	echo "Hapus juga extension-nya dari Zed: Extensions > SFTP File Sync > Uninstall."
}

install() {
	local with_keymap="$1"
	assert_install_home
	need node "Pasang Node.js 20 atau lebih baru."
	need npm "Pasang npm."
	local node_major
	node_major="$(node -p 'process.versions.node.split(".")[0]')"
	[ "$node_major" -ge 20 ] || die "Node.js $node_major terlalu lama, minimal 20."
	command -v rustup >/dev/null 2>&1 || echo "peringatan: rustup tidak ditemukan. Zed butuh rustup untuk mengompilasi dev extension." >&2

	echo "==> Build language server"
	(cd "$REPO_DIR/server" && npm ci --no-audit --no-fund && npm run build)

	echo "==> Pasang server ke $INSTALL_HOME/server"
	mkdir -p "$INSTALL_HOME"
	touch "$INSTALL_HOME/$INSTALL_MARKER"
	local staging="$INSTALL_HOME/server.new"
	rm -rf "$staging"
	mkdir -p "$staging"
	cp -R "$REPO_DIR/server/dist" "$REPO_DIR/server/package.json" "$REPO_DIR/server/package-lock.json" "$staging/"
	(cd "$staging" && npm ci --omit=dev --no-audit --no-fund)
	chmod +x "$staging/dist/cli.js"
	rm -rf "$INSTALL_HOME/server"
	mv "$staging" "$INSTALL_HOME/server"

	echo "==> Salin source extension ke $INSTALL_HOME/extension"
	# Zed menyimpan dev extension sebagai symlink, jadi foldernya harus tetap ada setelah repo dihapus.
	rm -rf "$INSTALL_HOME/extension"
	mkdir -p "$INSTALL_HOME/extension"
	cp -R "$REPO_DIR/extension.toml" "$REPO_DIR/Cargo.toml" "$REPO_DIR/src" "$REPO_DIR/LICENSE" "$INSTALL_HOME/extension/"
	[ -f "$REPO_DIR/Cargo.lock" ] && cp "$REPO_DIR/Cargo.lock" "$INSTALL_HOME/extension/"

	echo "==> Buat command di $BIN_DIR"
	mkdir -p "$BIN_DIR"
	ln -sfn "$INSTALL_HOME/server/dist/cli.js" "$BIN_DIR/zed-sftp"
	ln -sfn "$INSTALL_HOME/server/dist/index.js" "$BIN_DIR/zed-sftp-server"

	echo "==> Tambah task SFTP ke $TASKS_FILE"
	update_tasks add

	if [ "$with_keymap" = yes ]; then
		echo "==> Tambah shortcut SFTP ke $KEYMAP_FILE"
		update_keymap add
	fi

	case ":$PATH:" in
		*":$BIN_DIR:"*) ;;
		*) echo "peringatan: $BIN_DIR belum ada di PATH. Tambahkan ke profil shell agar Zed menemukan zed-sftp-server." >&2 ;;
	esac

	echo
	echo "Selesai. Langkah terakhir di Zed:"
	next_steps_for_existing_extension
	cat <<EOF

Pemakaian:
  - Ctrl+Alt+U / Ctrl+Alt+Shift+D: upload / download file yang sedang dibuka
  - Ctrl+Shift+P > "task: spawn" > SFTP: Upload File / Download File / ...
  - Ctrl+. atau klik kanan di editor > Show Code Actions > SFTP: ...
EOF
}

case "${1:-}" in
	"") install yes ;;
	--no-keymap) install no ;;
	--uninstall) uninstall ;;
	-h|--help) sed -n '2,12p' "$0" ;;
	*) die "opsi tidak dikenal: $1 (pakai --help)" ;;
esac
