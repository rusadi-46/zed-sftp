# SFTP File Sync for Zed

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![Zed Extension](https://img.shields.io/badge/Zed-Extension-blue)](https://zed.dev)

SFTP File Sync is a Zed extension for SFTP/FTP file synchronization, inspired by the popular [vscode-sftp](https://github.com/Natizyskunk/vscode-sftp) extension.

## ✨ Features

- **Upload on Save** - Automatically upload files when you save them
- **Manual Upload/Download** - Upload or download files and folders on demand
- **Sync Folders** - Push the workspace to the server, or pull the server into the workspace
- **Delete Remote File** - Remove the server copy of a file, with confirmation
- **File Watcher** - Optionally upload or delete files changed outside Zed (git checkout, build tools)
- **Multiple Profiles** - Support for multiple server configurations
- **Ignore Patterns** - Exclude files and folders from uploads, downloads, and sync (like .git, node_modules)
- **Diff with Remote** - Compare the local file with the server copy in Zed's diff view
- **Remote Explorer** - Browse the server in the task terminal and open, download, upload, diff, or delete files from there
- **Download Confirmation** - Asks before a download overwrites local files
- **SSH Agent Authentication** - Use keys loaded into `ssh-agent` without storing passphrases
- **SSH Key Authentication** - Secure authentication with SSH keys
- **FTP and FTPS** - Plain FTP, or FTP over explicit or implicit TLS
- **Password Authentication** - Support for password-based authentication

## 🚀 How It Works

This extension uses a **Language Server Protocol (LSP)** approach to watch for file changes and trigger uploads. When you save a file in Zed, the language server detects the save event and automatically uploads the file to your configured SFTP server.

The language server is written in Node.js/TypeScript and uses the `ssh2-sftp-client` library for SFTP and `basic-ftp` for FTP/FTPS, providing the same functionality as vscode-sftp.

## 📦 Installation

### Requirements

| Requirement | Version | Why |
|-------------|---------|-----|
| Linux or macOS | - | `install.sh` is a Bash script. On Windows, use the manual setup in [DEVELOPMENT.md](DEVELOPMENT.md). |
| [Zed](https://zed.dev) | recent stable (tested on 1.30) | Editor that hosts the extension |
| [Node.js](https://nodejs.org) + npm | Node 20 or later | Builds and runs the language server and the `zed-sftp` CLI |
| [rustup](https://rustup.rs) | stable toolchain | Zed compiles dev extensions with your Rust toolchain |
| Git | any | Cloning the repository |
| OpenSSH client (`ssh`) | any | Optional; resolves host aliases from `~/.ssh/config` |
| `~/.local/bin` on `PATH` | - | Lets Zed and tasks find `zed-sftp-server` and `zed-sftp` |

Check them with:

```bash
node --version    # v20 or later
npm --version
rustup --version
echo "$PATH" | tr ':' '\n' | grep -x "$HOME/.local/bin"
```

If the last command prints nothing, add `export PATH="$HOME/.local/bin:$PATH"` to `~/.bashrc` or `~/.zshrc`, then restart Zed.

### Install Extension

The marketplace extension ID is `sftp-file-sync-lsp`. The `-lsp` suffix identifies this as a language-server extension, as required by Zed's [publishing prerequisites](https://zed.dev/docs/extensions/publishing/prerequisites#language-server-extensions). The display name remains **SFTP File Sync**.

The registry submission is pending. Until it is merged and published, use the development installation below.

Once published:

1. Open Zed
2. Open Extensions view: `Cmd+Shift+X` (Mac) or `Ctrl+Shift+X` (Linux/Windows)
3. Search for "SFTP File Sync"
4. Click "Install"

Install as a standalone dev extension (Linux/macOS):

```bash
git clone https://github.com/rusadi-46/zed-sftp
cd zed-sftp
./install.sh
```

The installer:

- builds the language server and installs it, with its production dependencies, into `~/.local/share/zed-sftp/server`
- copies the extension source to `~/.local/share/zed-sftp/extension`
- links `zed-sftp` (CLI) and `zed-sftp-server` (language server) into `~/.local/bin`
- adds the **SFTP: …** tasks to `~/.config/zed/tasks.json`, keeping your other tasks (a backup is written to `tasks.json.bak`)
- adds `Ctrl+Alt+U` / `Ctrl+Alt+Shift+D` shortcuts to `~/.config/zed/keymap.json` (skipped for keys you already use; pass `--no-keymap` to skip entirely)

Then in Zed open Extensions, uninstall any existing copy of SFTP File Sync, click **Install Dev Extension**, and select `~/.local/share/zed-sftp/extension`. The clone is no longer needed afterwards. Re-run `./install.sh` from a newer clone to update, or `./install.sh --uninstall` to remove everything. Override the locations with `ZED_SFTP_HOME`, `ZED_SFTP_BIN`, and `ZED_CONFIG_DIR`.

**If the extension is already installed**, the installer detects it and prints the steps to take:

| Current install | What to do |
|-----------------|------------|
| Dev extension from `~/.local/share/zed-sftp/extension` (re-running the installer to update) | Extensions → SFTP File Sync → **Rebuild**, then restart Zed |
| Dev extension from another folder (for example an old clone) | **Uninstall** it, then **Install Dev Extension** from `~/.local/share/zed-sftp/extension` |
| Marketplace version | **Uninstall** it, then **Install Dev Extension** from `~/.local/share/zed-sftp/extension` |

Both installs use the same extension ID, so Zed keeps only one of them. Uninstalling the extension in Zed does not touch your `.zed/sftp.json` files, tasks, or shortcuts.

The extension starts the language server from, in order: `lsp.sftp-server.binary` in Zed settings, `zed-sftp-server` on your `PATH`, then the `zed-sftp-server` npm package.

## ⚙️ Configuration

Create a `.zed/sftp.json` file in your project root. The file supports JSONC comments and trailing commas:

```json
{
  "name": "My Server",
  "protocol": "sftp",
  "host": "example.com",
  "port": 22,
  "username": "user",
  "remotePath": "/var/www/html",
  "uploadOnSave": true,
  "ignore": [
    ".git",
    "node_modules",
    ".zed"
  ]
}
```

**Keep credentials out of git.** `sftp.json` can hold a password or passphrase. Add it to the project's `.gitignore` before committing:

```gitignore
.zed/sftp.json
.vscode/sftp.json
```

The extension never uploads `.zed/sftp.json`, `.vscode/sftp.json`, or a root `sftp.json` to the server, even during Sync Workspace.

### Host Key Verification

SFTP connections verify the server's host key against your OpenSSH `known_hosts` files, the same ones `ssh` uses (including `UserKnownHostsFile` and `HostKeyAlias` from `~/.ssh/config`). This stops someone on your network from impersonating the server and capturing your password.

- **Host not in `known_hosts`:** the connection is refused. Run `ssh user@host` (add `-p PORT` for a non-standard port) once in a terminal, check the fingerprint, accept it, then retry in Zed.
- **Host key changed:** the connection is refused with a warning. Confirm the change with the server administrator before removing the old key with `ssh-keygen -R host`.
- `"strictHostKeyChecking": false` turns verification off. Use it only for throwaway test servers.

### Authentication Options

**SSH Agent (Recommended):**

Load the key into your SSH agent before opening Zed:

```bash
ssh-add ~/.ssh/id_ed25519
ssh-add -l
```

Then reference the agent in your configuration:

```json
{
  "username": "user",
  "agent": "$SSH_AUTH_SOCK"
}
```

`$SSH_AUTH_SOCK` is resolved from Zed's environment when the connection is opened. The private key and its passphrase are never stored in the SFTP configuration. If the socket changes, restart Zed or reload the extension so the language server receives the updated environment.

An explicit agent socket path is also supported. Windows users can set `"agent": "pageant"` when authenticating with Pageant.

**Direct SSH Key:**

```json
{
  "username": "user",
  "privateKeyPath": "~/.ssh/id_rsa",
  "passphrase": "optional-passphrase"
}
```

**Password:**
```json
{
  "username": "user",
  "password": "your-password"
}
```

**FTP / FTPS:**

FTP only supports username and password login. `privateKeyPath` and `agent` are rejected for FTP. Prefer FTPS over plain FTP, which sends the password unencrypted.

```json
{
  "protocol": "ftps",
  "host": "ftp.example.com",
  "username": "ftpuser",
  "password": "your-password",
  "remotePath": "/public_html"
}
```

- `"protocol": "ftps"` uses explicit TLS (`AUTH TLS`) on port 21. For implicit TLS (usually port 990), add `"secure": "implicit"` and `"port": 990`.
- Configs from vscode-sftp keep working: `"protocol": "ftp"` with `"secure": true` is treated as FTPS.
- TLS certificates are verified. For a self-signed certificate on a server you control, add `"secureOptions": { "rejectUnauthorized": false }`.
- Transfers use passive mode.

### Multiple Profiles

```json
{
  "username": "deploy",
  "privateKeyPath": "~/.ssh/id_rsa",
  "profiles": {
    "dev": {
      "host": "dev.example.com",
      "remotePath": "/var/www/dev"
    },
    "production": {
      "host": "prod.example.com",
      "remotePath": "/var/www/html"
    }
  },
  "defaultProfile": "dev"
}
```

With two or more profiles, open code actions (Cmd + . on macOS) in a workspace file and choose **SFTP: Switch from dev to production**. Switching selects the target for subsequent transfers, including upload on save. It does not transfer files or edit your configuration. Restarting the SFTP language server restores `defaultProfile`.

### Using Context Path

The `context` field allows you to specify a subdirectory within your workspace as the root for SFTP operations. This is useful for projects where only a specific folder should be synced.

**Example: WordPress Development**

```json
{
  "context": "site/wp-content/",
  "protocol": "sftp",
  "host": "example.com",
  "port": 2222,
  "username": "deploy",
  "remotePath": "/wp-content/",
  "uploadOnSave": true,
  "privateKeyPath": "~/.ssh/id_rsa"
}
```

With this configuration:
- **Local**: `site/wp-content/themes/style.css` (in your workspace)
- **Remote**: `/wp-content/themes/style.css` (on the server)

Files outside the `site/wp-content/` directory will be ignored and won't be uploaded.

## 🚀 Usage

### Quick Start

1. Run `./install.sh` and install the dev extension from `~/.local/share/zed-sftp/extension` (see [Installation](#-installation)).
2. Create `.zed/sftp.json` in the project root (see [Configuration](#️-configuration)).
3. Restart Zed, or run `editor: restart language server` from the command palette.
4. Open any file in the project and press `Ctrl+Alt+U` to upload it.

To check that the server picked up your configuration, open the command palette, run `dev: open language server logs`, and select **sftp-server**. You should see `SFTP config loaded for <host>`.

### Ways to Run a Transfer

| Action | Shortcut | Command palette (`task: spawn`) | Editor right-click → Show Code Actions (`Ctrl+.`) |
|--------|----------|---------------------------------|---------------------------------------------------|
| Upload current file | `Ctrl+Alt+U` | SFTP: Upload File | SFTP: Upload File |
| Download current file | `Ctrl+Alt+Shift+D` | SFTP: Download File | SFTP: Download File |
| Diff current file with remote | - | SFTP: Diff File with Remote | SFTP: Diff with Remote |
| Delete current file's remote copy | - | SFTP: Delete Remote File | SFTP: Delete Remote File |
| Upload current file's folder | - | SFTP: Upload Current Folder | SFTP: Upload Current Folder |
| Download current file's folder | - | SFTP: Download Current Folder | SFTP: Download Current Folder |
| Sync workspace to remote | - | SFTP: Sync Workspace | SFTP: Sync Workspace |
| Sync remote into workspace | - | SFTP: Sync Remote to Workspace | SFTP: Sync Remote to Workspace |
| Reconnect | - | - | SFTP: Reconnect |
| Switch profile (2+ profiles) | - | - | SFTP: Switch from … to … |

On macOS the shortcuts are the same keys (`ctrl-alt-…`). All actions apply to the file in the **active editor**. Shortcuts only fire while the editor has focus, so the file being transferred is always the one you are looking at.

Downloads, Sync Remote to Workspace, and Delete Remote File ask for confirmation first: a **Download / Delete / Cancel** prompt from code actions, or a `y/N` question in the task terminal. Uploads and Sync Workspace overwrite remote files without asking. Delete Remote File never touches the local file.

Both sync directions work from the `context` folder (or the workspace root when `context` is not set). They copy and overwrite files but never delete files that exist only on one side. Folder transfers and syncs show progress in Zed's status bar.

**Diff with Remote** downloads the server copy to a temporary folder and opens it next to your local file with `zed --diff`. It needs the Zed CLI (`zed`) on your `PATH`; if it is missing, run `cli: install cli binary` from the command palette.

Folder uploads, folder downloads, and both sync directions skip everything matched by `ignore`, plus `.git`, `node_modules`, and SFTP config files. Patterns without a `/` (for example `*.log`) match at any depth, like `.gitignore`.

Symlinks that point outside the `context` folder are never uploaded, so a link such as `key -> ~/.ssh/id_rsa` in a cloned project cannot leak to the server. Symlinks within the project are uploaded as regular files. Folder downloads stop with an error if the server returns a file name that would land outside the target folder.

**Project panel right-click is not supported.** Zed does not let extensions add items to the project panel context menu or the command palette, and tasks cannot read which file is selected in the panel. Open the file, then use a shortcut, a task, or the editor's code actions.

### Automatic Upload on Save

With `"uploadOnSave": true`, every save inside the configured `context` that is not matched by `ignore` is uploaded.

Dropped connections are automatically re-established and the interrupted operation is retried once. This includes connections invalidated while the computer is asleep.

### File Watcher

Upload on save only covers files saved in Zed. To also react to changes made outside Zed, such as `git checkout`, `git pull`, or a build step, enable the watcher:

```json
{
  "uploadOnSave": true,
  "watcher": {
    "files": "**/*.{php,css,js}",
    "autoUpload": true,
    "autoDelete": false
  }
}
```

- `autoUpload` uploads files that are created or changed. Files open in Zed are skipped when `uploadOnSave` is on, so a save is not uploaded twice.
- `autoDelete` deletes the remote copy when you delete a local file. Leave it off unless you need it: switching git branches can delete many files at once, and every deletion is mirrored to the server without a prompt.
- `ignore` patterns apply, and existing files are not uploaded when the watcher starts.
- The watcher restarts when you switch profiles. Restart the language server after editing `watcher` in `sftp.json`.

### Remote Explorer

Zed extensions cannot add side panels, so the explorer runs in the task terminal. Run `task: spawn` → **SFTP: Browse Remote**, or `zed-sftp browse <workspace-root>` in any terminal.

```text
SFTP example.com  /var/www/html/app
──────────────────────────────────────────
  ../
> Http/                           dir
  Kernel.php          4.2 KB  2026-11-30 08:00
──────────────────────────────────────────
```

| Key | Action |
|---|---|
| `↑` `↓` / `j` `k`, `PgUp` `PgDn`, `Home` `End` | Move |
| `Enter` / `→` / `l` | Open a folder, or download a file and open it in Zed |
| `←` / `h` / `Backspace` | Parent folder (stops at `remotePath`) |
| `d` | Diff the local file with the server copy |
| `D` | Download the file or folder without opening it |
| `u` | Upload the local copy of the selected entry |
| `x` | Delete the remote file (the local file is kept) |
| `r` | Refresh |
| `q` / `Esc` / `Ctrl+C` | Quit |

Files land at the matching path under `context`, so they work with upload on save right away. Overwriting a local file, downloading a folder, and deleting always ask `y/N`. Entries matched by `ignore` are marked `(ignored)` and cannot be transferred. Opening files needs the `zed` CLI on your `PATH` (`cli: install cli binary`). Folders cannot be deleted from the explorer.

### Command Palette (Zed Tasks)

`install.sh` adds tasks that call the `zed-sftp` CLI, which reads the same `.zed/sftp.json`. Open the command palette (`Ctrl+Shift+P` / `Cmd+Shift+P`), run `task: spawn`, and pick an **SFTP: …** task. The task terminal stays open when a transfer fails, so you can read the error.

To add the tasks by hand, copy [`examples/zed-tasks.example.json`](examples/zed-tasks.example.json) to `~/.config/zed/tasks.json` (global) or `.zed/tasks.json` (per project). `zed-sftp` must be on your `PATH`.

### Custom Shortcuts

`install.sh` binds `Ctrl+Alt+U` and `Ctrl+Alt+Shift+D` (`Ctrl+Alt+D` is "show desktop" on Ubuntu/GNOME). To change or add keys, edit `~/.config/zed/keymap.json`:

```json
[
  {
    "context": "Editor",
    "bindings": {
      "ctrl-alt-u": ["task::Spawn", { "task_name": "SFTP: Upload File" }],
      "ctrl-alt-shift-d": ["task::Spawn", { "task_name": "SFTP: Download File" }],
      "ctrl-alt-shift-u": ["task::Spawn", { "task_name": "SFTP: Upload Current Folder" }]
    }
  }
]
```

### CLI

```bash
zed-sftp <upload|download|upload-folder|download-folder|diff|delete-remote|sync|sync-remote|browse> <workspace-root> [path] [--profile=name] [--yes]

# Examples
zed-sftp upload ~/www/my-site ~/www/my-site/app/index.php
zed-sftp diff ~/www/my-site ~/www/my-site/app/index.php
zed-sftp sync-remote ~/www/my-site --yes
zed-sftp download-folder ~/www/my-site ~/www/my-site/resources/views --profile=staging --yes
zed-sftp sync ~/www/my-site
zed-sftp browse ~/www/my-site ~/www/my-site/app   # start in the remote copy of app/
```

The workspace root is the folder that contains `.zed/sftp.json`. Paths outside it are rejected. The exit code is non-zero on failure.

`download`, `download-folder`, `sync-remote`, and `delete-remote` ask `y/N` first. In scripts or other non-interactive shells they refuse to run unless you pass `--yes`.

### Uninstall

```bash
./install.sh --uninstall
```

This removes the server, the CLI, and the SFTP tasks and shortcuts. Your other tasks and keybindings are kept. Then uninstall the extension from Zed's Extensions view.

### Configuration Options

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `name` | string | - | Connection name |
| `protocol` | string | `sftp` | `sftp`, `ftp`, or `ftps` |
| `secure` | boolean \| `"implicit"` | `false` | FTP only: `true` for explicit TLS, `"implicit"` for implicit TLS |
| `secureOptions` | object | - | FTPS only: Node.js TLS options, for example `{ "rejectUnauthorized": false }` |
| `strictHostKeyChecking` | boolean | `true` | SFTP only: refuse servers whose host key is unknown or does not match `known_hosts` |
| `host` | string | **required** | Server hostname |
| `port` | number | `22` (SFTP), `21` (FTP) | Server port |
| `username` | string | **required** | Username |
| `password` | string | - | Password. Required for FTP/FTPS; for SFTP prefer `agent` or `privateKeyPath` |
| `privateKeyPath` | string | - | Path to SSH private key |
| `passphrase` | string | - | SSH key passphrase used with `privateKeyPath` |
| `agent` | string | - | `$SSH_AUTH_SOCK`, an explicit agent socket path, or `pageant` |
| `remotePath` | string | **required** | Remote directory path |
| `localPath` | string | workspace | Local directory path |
| `context` | string | - | Local subdirectory to use as root (e.g., `"site/wp-content/"`) |
| `uploadOnSave` | boolean | `false` | Auto-upload on save |
| `ignore` | string[] | `[]` | Ignore patterns (glob). Patterns without `/` match at any depth |
| `concurrency` | number | `4` | Max concurrent transfers |
| `connectTimeout` | number | `10000` | Connection timeout (ms) |
| `keepalive` | number | `0` | SSH keepalive interval in milliseconds (`0` disables keepalives) |
| `watcher.files` | string | `**/*` | Glob, relative to `context`, of files the watcher reacts to |
| `watcher.autoUpload` | boolean | `false` | Upload files created or changed outside Zed |
| `watcher.autoDelete` | boolean | `false` | Delete the remote copy when a local file is deleted |

## 📚 Documentation

- **[ARCHITECTURE.md](ARCHITECTURE.md)** - How the extension works
- **[DEVELOPMENT.md](DEVELOPMENT.md)** - Development guide
- **[RELEASING.md](RELEASING.md)** - npm and Zed registry release checklist
- **[CONTRIBUTING.md](CONTRIBUTING.md)** - How to contribute
- **[examples/](examples/)** - Configuration examples

## 🔧 Troubleshooting

### Extension Not Working

1. **Check Node.js is installed**:
   ```bash
   node --version  # Should be v20 or later
   ```

2. **Check Zed logs**:
   - Open command palette: `Cmd+Shift+P`
   - Run: "zed: open log"
   - Look for SFTP-related errors

3. **Verify configuration**:
   - Ensure `.zed/sftp.json` exists
   - Check JSON syntax is valid
   - Verify credentials are correct

### Connection Issues

1. **Test SSH connection**:
   ```bash
   ssh user@host
   ```

2. **Check SSH key**:
   ```bash
   ssh-add -l  # List loaded keys
   ssh-add ~/.ssh/id_rsa  # Add key if needed
   ```

3. **Verify remote path**:
   ```bash
   sftp user@host
   cd /remote/path  # Should work
   ```

### Files Not Uploading

1. Check `uploadOnSave` is `true` in config
2. Verify file is not in `ignore` patterns
3. Check file permissions on remote server
4. Look for errors in Zed log

## 🎯 Comparison with vscode-sftp

| Feature | vscode-sftp | zed-sftp | Status |
|---------|-------------|----------|--------|
| Upload on Save | ✅ | ✅ | Implemented |
| Download Files | ✅ | ✅ | Implemented |
| Sync Folders | ✅ | ✅ | Implemented |
| SSH Agent | ✅ | ✅ | Implemented |
| SSH Keys | ✅ | ✅ | Implemented |
| Password Auth | ✅ | ✅ | Implemented |
| Multiple Profiles | ✅ | ✅ | Implemented |
| Ignore Patterns | ✅ | ✅ | Implemented |
| Remote Explorer | ✅ | ✅ | Implemented (terminal) |
| Diff with Remote | ✅ | ✅ | Implemented (file) |
| FTP/FTPS | ✅ | ✅ | Implemented |
| File Watcher | ✅ | ✅ | Implemented (opt-in) |

## Alternative Solutions (If This Doesn't Work)

If you need SFTP functionality and this extension doesn't work for you:

### 1. Use External Tools

You can use command-line SFTP tools alongside Zed:

- **rsync** - For syncing directories
  ```bash
  rsync -avz --exclude='.git' /local/path/ user@host:/remote/path/
  ```

- **lftp** - For FTP/SFTP operations
  ```bash
  lftp sftp://user@host -e "mirror -R /local/path /remote/path; quit"
  ```

- **sshfs** - Mount remote directory locally
  ```bash
  sshfs user@host:/remote/path /local/mount/point
  ```

### 2. Use Zed Tasks

You can configure Zed tasks to run sync commands. Create a `.zed/tasks.json`:

```json
[
  {
    "label": "Upload to Server",
    "command": "rsync",
    "args": ["-avz", "--exclude='.git'", ".", "user@host:/remote/path/"]
  },
  {
    "label": "Download from Server",
    "command": "rsync",
    "args": ["-avz", "user@host:/remote/path/", "."]
  }
]
```

### 3. Use Git-based Deployment

If your remote server supports Git:

```bash
# On your local machine
git push production main

# On the server (post-receive hook)
git --work-tree=/var/www/html --git-dir=/var/repo/site.git checkout -f
```

### 4. File Watchers with Scripts

Use file watchers like `watchman` or `fswatch` to automatically sync on save:

```bash
# Install fswatch
brew install fswatch  # macOS
apt-get install fswatch  # Linux

# Watch and sync
fswatch -o . | xargs -n1 -I{} rsync -avz . user@host:/remote/path/
```

## Configuration Format (Future)

When Zed supports file system extensions, the configuration might look like:

```json
{
  "name": "My Server",
  "protocol": "sftp",
  "host": "example.com",
  "port": 22,
  "username": "user",
  "remotePath": "/var/www/html",
  "uploadOnSave": true,
  "ignore": [
    ".git",
    ".vscode",
    "node_modules"
  ]
}
```

## Features from vscode-sftp That Would Be Implemented

- ✅ SFTP/FTP/FTPS protocols
- ✅ Upload on save
- ✅ Download files/folders
- ✅ Upload files/folders
- ✅ Sync local to remote
- ✅ Sync remote to local
- ✅ Diff with remote
- ✅ Multiple profiles
- ✅ SSH key authentication
- ✅ Connection hopping (proxy)
- ✅ File watcher
- ✅ Ignore patterns

## Development

To develop this extension locally:

1. Install Rust via rustup:
   ```bash
   curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
   ```

2. Clone this repository:
   ```bash
   git clone https://github.com/andreyc0d3r/zed-sftp
   cd zed-sftp
   ```

3. Install as dev extension in Zed:
   - Open Zed
   - Open the Extensions view (Cmd+Shift+X)
   - Click "Install Dev Extension"
   - Select this directory

## Contributing

Contributions are welcome! However, please note that significant functionality will require updates to Zed's extension API itself.

If you're interested in helping:

1. Monitor Zed's extension API development
2. Contribute to Zed core to add file system extension support
3. Help design the API for file system operations

## 🤝 Contributing

Contributions are welcome! See [CONTRIBUTING.md](CONTRIBUTING.md) for guidelines.

### Development Setup

```bash
git clone https://github.com/andreyc0d3r/zed-sftp
cd zed-sftp
./build.sh
```

See [DEVELOPMENT.md](DEVELOPMENT.md) for detailed development instructions.

## 📝 Changelog

### v0.1.0 (Initial Release)

- ✅ Upload on save functionality
- ✅ Manual upload/download commands
- ✅ Folder sync operations
- ✅ SSH key authentication
- ✅ Password authentication
- ✅ Multiple profiles support
- ✅ Ignore patterns
- ✅ Configuration via `.zed/sftp.json`

## 🗺️ Roadmap

- [x] Remote file explorer (terminal)
- [x] Diff with remote files
- [x] FTP/FTPS protocol support
- [x] File system watcher (beyond save events)
- [x] Progress indicators
- [ ] Conflict resolution
- [ ] Transfer queue
- [ ] Bandwidth throttling

## 📚 Resources

- [Zed Extension Documentation](https://zed.dev/docs/extensions)
- [Zed Extension API](https://docs.rs/zed_extension_api/)
- [Language Server Protocol](https://microsoft.github.io/language-server-protocol/)
- [ssh2-sftp-client](https://github.com/theophilusx/ssh2-sftp-client)
- [Original vscode-sftp](https://github.com/Natizyskunk/vscode-sftp)

## ⭐ Show Your Support

If you find this extension useful, please:
- ⭐ Star this repository
- 🐛 Report bugs and issues
- 💡 Suggest new features
- 🤝 Contribute code or documentation

## 📄 License

MIT License - See [LICENSE](LICENSE) for details

## 🙏 Acknowledgments

- **Natizyskunk** - For the excellent [vscode-sftp](https://github.com/Natizyskunk/vscode-sftp) extension that inspired this project
- **Zed Team** - For building an amazing editor and extension system
- **Contributors** - Everyone who helps improve this extension

---

**Made with ❤️ for the Zed community**
