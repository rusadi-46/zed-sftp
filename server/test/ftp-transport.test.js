const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const { FtpTransport } = require("../dist/ftp-transport");

// Pengganti basic-ftp Client dengan filesystem remote di memori.
function fakeFtp(remote = {}) {
  const calls = [];
  const ftp = {
    closed: false,
    calls,
    remote,
    access: async (options) => { calls.push(["access", options]); },
    close: () => { ftp.closed = true; },
    ensureDir: async (dir) => { calls.push(["ensureDir", dir]); },
    uploadFrom: async (local, remotePath) => { remote[remotePath] = fs.readFileSync(local, "utf8"); },
    downloadTo: async (local, remotePath) => { fs.writeFileSync(local, remote[remotePath]); },
    remove: async (remotePath) => { delete remote[remotePath]; },
    list: async (dir) => {
      const names = new Map();
      for (const key of Object.keys(remote)) {
        if (!key.startsWith(dir + "/")) continue;
        const [name, ...rest] = key.slice(dir.length + 1).split("/");
        names.set(name, rest.length > 0 || names.get(name) === true);
      }
      return [...names].map(([name, isDirectory]) => ({ name, isDirectory, isFile: !isDirectory }));
    },
  };
  return ftp;
}

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "zed-sftp-ftp-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("connect maps config to basic-ftp access options", async () => {
  const clients = [];
  const transport = new FtpTransport((timeout) => { const ftp = fakeFtp(); ftp.timeout = timeout; clients.push(ftp); return ftp; });

  await transport.connect({ host: "h", username: "u", password: "p", secure: false, readyTimeout: 5000 });
  await transport.connect({ host: "h", port: 2121, username: "u", password: "p", secure: true, secureOptions: { rejectUnauthorized: false } });

  assert.deepEqual(clients[0].calls[0], ["access", { host: "h", port: 21, user: "u", password: "p", secure: false, secureOptions: undefined }]);
  assert.equal(clients[0].timeout, 5000);
  assert.equal(clients[0].closed, true, "reconnecting closes the previous control connection");
  assert.deepEqual(clients[1].calls[0][1], { host: "h", port: 2121, user: "u", password: "p", secure: true, secureOptions: { rejectUnauthorized: false } });
});

test("operations after end report ERR_NOT_CONNECTED so SftpClient reconnects", async () => {
  const transport = new FtpTransport(() => fakeFtp());
  const ended = [];
  transport.on("end", () => ended.push(true));

  await transport.connect({ host: "h", username: "u", password: "p", secure: false });
  await transport.end();

  assert.equal(ended.length, 1);
  await assert.rejects(transport.put("/tmp/x", "/r/x"), (error) => error.code === "ERR_NOT_CONNECTED");
});

test("uploadDir recurses, applies the filter, and emits upload events", async (t) => {
  const local = tempDir(t);
  fs.mkdirSync(path.join(local, "css"));
  fs.mkdirSync(path.join(local, "node_modules"));
  fs.writeFileSync(path.join(local, "index.php"), "php");
  fs.writeFileSync(path.join(local, "css", "app.css"), "css");
  fs.writeFileSync(path.join(local, "node_modules", "dep.js"), "dep");
  const ftp = fakeFtp();
  const transport = new FtpTransport(() => ftp);
  const uploaded = [];
  transport.on("upload", (event) => uploaded.push(event.destination));
  await transport.connect({ host: "h", username: "u", password: "p", secure: false });

  await transport.uploadDir(local, "/srv", { filter: (p) => !p.includes("node_modules") });

  assert.deepEqual(ftp.remote, { "/srv/index.php": "php", "/srv/css/app.css": "css" });
  assert.deepEqual(uploaded.sort(), ["/srv/css/app.css", "/srv/index.php"]);
  assert.ok(ftp.calls.some(([name, dir]) => name === "ensureDir" && dir === "/srv/css"));
});

test("downloadDir recurses, applies the filter, and rejects unsafe names", async (t) => {
  const local = tempDir(t);
  const ftp = fakeFtp({ "/srv/index.php": "php", "/srv/css/app.css": "css", "/srv/error.log": "log" });
  const transport = new FtpTransport(() => ftp);
  const downloaded = [];
  transport.on("download", (event) => downloaded.push(event.source));
  await transport.connect({ host: "h", username: "u", password: "p", secure: false });

  await transport.downloadDir("/srv", local, { filter: (p) => !p.endsWith(".log") });

  assert.equal(fs.readFileSync(path.join(local, "index.php"), "utf8"), "php");
  assert.equal(fs.readFileSync(path.join(local, "css", "app.css"), "utf8"), "css");
  assert.equal(fs.existsSync(path.join(local, "error.log")), false);
  assert.deepEqual(downloaded.sort(), ["/srv/css/app.css", "/srv/index.php"]);

  ftp.list = async () => [{ name: "../escape.php", isDirectory: false, isFile: true }];
  await assert.rejects(transport.downloadDir("/srv", local), /Unsafe remote file name/);
  assert.equal(fs.existsSync(path.join(local, "..", "escape.php")), false);
});

test("list maps FTP entries to name, type, size, and time, without dot entries", async () => {
  const ftp = fakeFtp();
  ftp.list = async () => [
    { name: ".", isDirectory: true, isSymbolicLink: false, size: 0 },
    { name: "app", isDirectory: true, isSymbolicLink: false, size: 0, modifiedAt: new Date(1000) },
    { name: "current", isDirectory: false, isSymbolicLink: true, size: 7 },
    { name: "index.php", isDirectory: false, isSymbolicLink: false, size: 42, modifiedAt: new Date(5000) },
  ];
  const transport = new FtpTransport(() => ftp);
  await transport.connect({ host: "h", username: "u", password: "p", secure: false });

  assert.deepEqual(await transport.list("/srv"), [
    { name: "app", type: "d", size: 0, modifyTime: 1000 },
    { name: "current", type: "l", size: 7, modifyTime: 0 },
    { name: "index.php", type: "-", size: 42, modifyTime: 5000 },
  ]);
});
