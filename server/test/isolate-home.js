// Test tidak boleh menyentuh ~/.ssh milik pengguna. HOME diarahkan ke folder sementara, dan `ssh`
// palsu di depan PATH menggantikan `ssh -G`: OpenSSH asli mencetak path known_hosts dari home
// sebenarnya (getpwuid), bukan dari HOME. Proses anak (server LSP) mewarisi keduanya.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const home = fs.mkdtempSync(path.join(os.tmpdir(), "zed-sftp-home-"));
const bin = path.join(home, "bin");
fs.mkdirSync(bin);
fs.writeFileSync(
  path.join(bin, "ssh"),
  '#!/bin/sh\nprintf "hostname %s\\nport 22\\nuserknownhostsfile %s/.ssh/known_hosts\\nglobalknownhostsfile none\\n" "$3" "$HOME"\n',
  { mode: 0o755 },
);
process.env.HOME = home;
process.env.USERPROFILE = home;
process.env.PATH = `${bin}${path.delimiter}${process.env.PATH}`;
process.on("exit", () => fs.rmSync(home, { recursive: true, force: true }));

module.exports = home;
