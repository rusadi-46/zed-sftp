const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");

const { SftpClient } = require("../dist/sftp-client");

function createClient(configOverrides = {}) {
  const messages = [];
  const connection = {
    console: {
      log: (message) => messages.push({ level: "log", message }),
      warn: (message) => messages.push({ level: "warn", message }),
    },
  };
  const configManager = {
    getRemotePath: (localPath) => path.posix.join("/remote", path.basename(localPath)),
  };
  const client = new SftpClient(
    {
      host: "example.com",
      username: "deploy",
      password: "secret",
      remotePath: "/remote",
      ...configOverrides,
    },
    connection,
    configManager,
  );

  return { client, transport: client.client, messages };
}

function restoreEnvironmentVariable(name, value) {
  if (value === undefined) {
    delete process.env[name];
  } else {
    process.env[name] = value;
  }
}

test("uses SSH_AUTH_SOCK for SSH agent authentication", async (t) => {
  const originalSocket = process.env.SSH_AUTH_SOCK;
  process.env.SSH_AUTH_SOCK = "/tmp/zed-sftp-test-agent.sock";
  t.after(() => restoreEnvironmentVariable("SSH_AUTH_SOCK", originalSocket));

  const { client, transport } = createClient({
    password: undefined,
    agent: "$SSH_AUTH_SOCK",
  });
  let connectConfig;

  transport.connect = async (config) => {
    connectConfig = config;
  };
  transport.mkdir = async () => "/remote";
  transport.put = async () => "/remote/index.js";

  await client.uploadFile("/workspace/index.js");

  assert.equal(connectConfig.agent, "/tmp/zed-sftp-test-agent.sock");
  assert.equal(connectConfig.password, undefined);
  assert.equal(connectConfig.privateKey, undefined);
});

test("passes an explicit SSH agent socket through unchanged", async () => {
  const { client, transport } = createClient({
    password: undefined,
    agent: "pageant",
  });
  let connectConfig;

  transport.connect = async (config) => {
    connectConfig = config;
  };
  transport.mkdir = async () => "/remote";
  transport.put = async () => "/remote/index.js";

  await client.uploadFile("/workspace/index.js");

  assert.equal(connectConfig.agent, "pageant");
});

test("reports when SSH_AUTH_SOCK is unavailable", async (t) => {
  const originalSocket = process.env.SSH_AUTH_SOCK;
  delete process.env.SSH_AUTH_SOCK;
  t.after(() => restoreEnvironmentVariable("SSH_AUTH_SOCK", originalSocket));

  const { client, transport } = createClient({
    password: undefined,
    agent: "$SSH_AUTH_SOCK",
  });
  transport.connect = async () => {
    assert.fail("transport.connect should not be called without SSH_AUTH_SOCK");
  };

  await assert.rejects(
    client.uploadFile("/workspace/index.js"),
    /SSH agent authentication requires SSH_AUTH_SOCK to be set in Zed's environment/,
  );
});

test("reconnects after the SSH transport closes", async () => {
  const { client, transport } = createClient({ keepalive: 15000 });
  const connectConfigs = [];
  let uploadCount = 0;

  transport.connect = async (config) => {
    connectConfigs.push(config);
  };
  transport.mkdir = async () => "/remote";
  transport.put = async () => {
    uploadCount += 1;
    return "/remote/index.js";
  };

  await client.uploadFile("/workspace/index.js");
  transport.client.emit("close");
  await client.uploadFile("/workspace/index.js");

  assert.equal(connectConfigs.length, 2);
  assert.equal(connectConfigs[0].keepaliveInterval, 15000);
  assert.equal(uploadCount, 2);
});

test("retries an operation once when a stale connection is detected", async () => {
  const { client, transport, messages } = createClient();
  let connectCount = 0;
  let endCount = 0;
  let uploadCount = 0;

  transport.connect = async () => {
    connectCount += 1;
  };
  transport.end = async () => {
    endCount += 1;
    return true;
  };
  transport.mkdir = async () => "/remote";
  transport.put = async () => {
    uploadCount += 1;
    if (uploadCount === 1) {
      throw new Error("put: No SFTP connection available");
    }
    return "/remote/index.js";
  };

  await client.uploadFile("/workspace/index.js");

  assert.equal(connectCount, 2);
  assert.equal(endCount, 1);
  assert.equal(uploadCount, 2);
  assert.equal(
    messages.some(({ message }) => message.includes("reconnecting and retrying once")),
    true,
  );
});

test("supports manually reconnecting without restarting the language server", async () => {
  const { client, transport } = createClient();
  let connectCount = 0;
  let endCount = 0;

  transport.connect = async () => {
    connectCount += 1;
  };
  transport.end = async () => {
    endCount += 1;
    return true;
  };

  await Promise.all([client.reconnect(), client.reconnect()]);
  await client.reconnect();

  assert.equal(connectCount, 2);
  assert.equal(endCount, 2);
});

test("does not reconnect for an SFTP operation error", async () => {
  const { client, transport } = createClient();
  let connectCount = 0;
  let endCount = 0;

  transport.connect = async () => {
    connectCount += 1;
  };
  transport.end = async () => {
    endCount += 1;
    return true;
  };
  transport.mkdir = async () => {
    const error = new Error("mkdir: Permission denied");
    error.code = "EACCES";
    throw error;
  };

  await assert.rejects(client.uploadFile("/workspace/index.js"), /Permission denied/);

  assert.equal(connectCount, 1);
  assert.equal(endCount, 0);
});

test("resolves the OpenSSH alias and honors the project port override", async (t) => {
  const childProcess = require("node:child_process");
  t.mock.method(childProcess, "execFile", (file, args, options, callback) => {
    assert.deepEqual(args, ["-G", "--", "myserver"]);
    callback(null, "hostname internal.example.com\r\nport 2222\r\n");
  });
  for (const port of [undefined, 2200]) {
    const { client, transport } = createClient({ host: "myserver", port });
    transport.connect = async (config) => {
      assert.equal(config.host, "internal.example.com");
      assert.equal(config.port, port ?? 2222);
      assert.equal(config.username, "deploy");
    };
    await client.reconnect();
  }
});

test("uses the literal endpoint when OpenSSH is unavailable", async (t) => {
  t.mock.method(require("node:child_process"), "execFile", (file, args, options, callback) => {
    callback(Object.assign(new Error("missing executable"), { code: "ENOENT" }));
  });
  const { client, transport } = createClient();
  transport.connect = async (config) => {
    assert.equal(config.host, "example.com");
    assert.equal(config.port, 22);
  };
  await client.reconnect();
});

async function createWorkspaceClient(t, config = {}) {
  const fs = require("node:fs");
  const os = require("node:os");
  const { ConfigManager } = require("../dist/config");
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "zed-sftp-filter-"));
  t.after(() => fs.rmSync(workspace, { recursive: true, force: true }));
  fs.mkdirSync(path.join(workspace, ".zed"));
  fs.writeFileSync(
    path.join(workspace, ".zed", "sftp.json"),
    JSON.stringify({ host: "example.com", username: "deploy", password: "secret", remotePath: "/srv/app", ignore: ["*.log"], ...config }),
  );
  const configManager = new ConfigManager(workspace);
  const loaded = await configManager.loadConfig();
  const connection = { console: { log() {}, warn() {} } };
  const client = new SftpClient(loaded, connection, configManager);
  const transport = client.client;
  transport.connect = async () => {};
  return { client, transport, workspace };
}

test("folder upload and sync skip ignored paths, including the SFTP config", async (t) => {
  const { client, transport, workspace } = await createWorkspaceClient(t);
  const filters = [];
  transport.uploadDir = async (_src, _dst, options) => { filters.push(options.filter); };

  await client.uploadFolder(workspace);
  await client.syncFolder();

  assert.equal(filters.length, 2);
  for (const filter of filters) {
    assert.equal(filter(path.join(workspace, ".zed", "sftp.json"), false), false);
    assert.equal(filter(path.join(workspace, ".git"), true), false);
    assert.equal(filter(path.join(workspace, "storage", "debug.log"), false), false);
    assert.equal(filter(path.join(workspace, "app", "index.php"), false), true);
  }
});

test("folder download maps remote paths onto local ignore rules", async (t) => {
  const { client, transport, workspace } = await createWorkspaceClient(t);
  let filter;
  transport.downloadDir = async (_src, _dst, options) => { filter = options.filter; };

  await client.downloadFolder(path.join(workspace, "app"));

  assert.equal(filter("/srv/app/app/node_modules", true), false);
  assert.equal(filter("/srv/app/app/error.log", false), false);
  assert.equal(filter("/srv/app/app/Http/Kernel.php", false), true);
});

test("sync uses the context path in both directions", async (t) => {
  const { client, transport, workspace } = await createWorkspaceClient(t, { context: "site" });
  const calls = [];
  transport.uploadDir = async (src, dst, options) => { calls.push(["up", src, dst, options.filter]); };
  transport.downloadDir = async (src, dst, options) => { calls.push(["down", src, dst, options.filter]); };

  await client.syncFolder();
  await client.syncRemoteToLocal();

  const site = path.join(workspace, "site");
  assert.deepEqual(calls.map(([kind, src, dst]) => [kind, src, dst]), [["up", site, "/srv/app"], ["down", "/srv/app", site]]);
  assert.equal(calls[1][3]("/srv/app/storage/app.log", false), false);
  assert.equal(calls[1][3]("/srv/app/index.php", false), true);
});

test("deleteRemote removes the mapped remote file and rejects paths outside the context", async (t) => {
  const { client, transport, workspace } = await createWorkspaceClient(t, { context: "site" });
  const deleted = [];
  transport.delete = async (remotePath) => { deleted.push(remotePath); };

  await client.deleteRemote(path.join(workspace, "site", "css", "app.css"));
  await assert.rejects(client.deleteRemote(path.join(workspace, "other.php")), /outside context path/);

  assert.deepEqual(deleted, ["/srv/app/css/app.css"]);
});

test("onTransfer reports per-file events until unsubscribed", async (t) => {
  const { client, transport } = await createWorkspaceClient(t);
  const seen = [];
  const stop = client.onTransfer((event) => seen.push(event.source));

  transport.client.emit("upload", { source: "/a", destination: "/r/a" });
  transport.client.emit("download", { source: "/r/b", destination: "/b" });
  stop();
  transport.client.emit("upload", { source: "/c", destination: "/r/c" });

  assert.deepEqual(seen, ["/a", "/r/b"]);
});

test("FTP configs use the FTP transport and switching protocol swaps it", async () => {
  const { FtpTransport } = require("../dist/ftp-transport");
  const { client } = createClient({ protocol: "ftp", port: 2121 });
  assert.ok(client.client instanceof FtpTransport);

  let options;
  client.client.connect = async (value) => { options = value; };
  client.client.mkdir = async () => {};
  client.client.put = async () => {};
  await client.uploadFile("/workspace/index.js");
  assert.deepEqual(
    { host: options.host, port: options.port, username: options.username, password: options.password, secure: options.secure },
    { host: "example.com", port: 2121, username: "deploy", password: "secret", secure: false },
  );

  await client.updateConfig({ host: "example.com", username: "deploy", password: "secret", remotePath: "/remote", protocol: "sftp" });
  assert.equal(client.client instanceof FtpTransport, false);
});

test("a dropped FTP control connection is retried once", async () => {
  const { client, messages } = createClient({ protocol: "ftp" });
  const transport = client.client;
  let connects = 0;
  let puts = 0;
  transport.connect = async () => { connects += 1; };
  transport.end = async () => {};
  transport.mkdir = async () => {};
  transport.put = async () => {
    puts += 1;
    if (puts === 1) throw new Error("Client is closed because the server closed the connection");
  };

  await client.uploadFile("/workspace/index.js");

  assert.equal(connects, 2);
  assert.equal(puts, 2);
  assert.ok(messages.some(({ message }) => /FTP connection lost during file upload/.test(message)));
});

test("FTPS can be enabled with protocol ftps or the vscode-sftp secure flag", async () => {
  const secureFor = async (config) => {
    const { client } = createClient(config);
    let options;
    client.client.connect = async (value) => { options = value; };
    client.client.mkdir = async () => {};
    client.client.put = async () => {};
    await client.uploadFile("/workspace/index.js");
    return options.secure;
  };

  assert.equal(await secureFor({ protocol: "ftps" }), true);
  assert.equal(await secureFor({ protocol: "ftps", secure: "implicit" }), "implicit");
  assert.equal(await secureFor({ protocol: "ftp", secure: true }), true);
  assert.equal(await secureFor({ protocol: "ftp" }), false);
});
