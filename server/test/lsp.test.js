require("./isolate-home");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const test = require("node:test");
const { pathToFileURL } = require("node:url");

function startServer({ onRequest = () => null } = {}) {
  const child = spawn(process.execPath, [path.join(__dirname, "..", "dist", "index.js"), "--stdio"], {
    stdio: ["pipe", "pipe", "pipe"],
  });
  const pending = new Map();
  let buffer = Buffer.alloc(0);
  let nextId = 1;
  let stderr = "";
  const notifications = [];

  child.stderr.on("data", (chunk) => {
    stderr += chunk.toString();
  });

  child.stdout.on("data", (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);

    while (true) {
      const headerEnd = buffer.indexOf("\r\n\r\n");
      if (headerEnd === -1) {
        return;
      }

      const header = buffer.subarray(0, headerEnd).toString("ascii");
      const lengthMatch = header.match(/Content-Length: (\d+)/i);
      if (!lengthMatch) {
        throw new Error(`Missing Content-Length header: ${header}`);
      }

      const contentLength = Number(lengthMatch[1]);
      const messageEnd = headerEnd + 4 + contentLength;
      if (buffer.length < messageEnd) {
        return;
      }

      const message = JSON.parse(buffer.subarray(headerEnd + 4, messageEnd).toString("utf8"));
      buffer = buffer.subarray(messageEnd);

      if (message.method && message.id !== undefined) {
        // Request dari server ke klien, mis. window/showMessageRequest.
        Promise.resolve(onRequest(message)).then((result) => send({ id: message.id, result }));
        continue;
      }

      if (message.method) {
        notifications.push(message);
        continue;
      }

      if (message.id !== undefined && pending.has(message.id)) {
        const { resolve, reject, timeout } = pending.get(message.id);
        clearTimeout(timeout);
        pending.delete(message.id);
        if (message.error) {
          reject(new Error(JSON.stringify(message.error)));
        } else {
          resolve(message.result);
        }
      }
    }
  });

  function send(message) {
    const content = JSON.stringify({ jsonrpc: "2.0", ...message });
    child.stdin.write(`Content-Length: ${Buffer.byteLength(content)}\r\n\r\n${content}`);
  }

  function request(method, params) {
    const id = nextId;
    nextId += 1;

    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`Timed out waiting for ${method}. stderr: ${stderr}`));
      }, 2000);
      pending.set(id, { resolve, reject, timeout });
      send({ id, method, params });
    });
  }

  return { child, request, send, notifications };
}

test("LSP initializes from rootUri and returns executable SFTP code actions", async (t) => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "zed-sftp-lsp-"));
  fs.mkdirSync(path.join(workspace, ".zed"));
  fs.writeFileSync(
    path.join(workspace, ".zed", "sftp.json"),
    JSON.stringify({
      host: "example.com",
      username: "deploy",
      password: "secret",
      remotePath: "/remote",
    }),
  );

  const filePath = path.join(workspace, "index.js");
  fs.writeFileSync(filePath, "console.log('test');\n");

  const server = startServer();
  t.after(() => {
    server.child.kill();
    fs.rmSync(workspace, { recursive: true, force: true });
  });

  const initialization = await server.request("initialize", {
    processId: null,
    rootUri: pathToFileURL(workspace).href,
    workspaceFolders: null,
    capabilities: {},
  });

  assert.equal(initialization.capabilities.codeActionProvider, true);
  assert.deepEqual(initialization.capabilities.executeCommandProvider.commands, [
    "sftp.upload",
    "sftp.download",
    "sftp.sync",
    "sftp.syncRemote",
    "sftp.deleteRemote",
    "sftp.uploadFolder",
    "sftp.downloadFolder",
    "sftp.diff",
    "sftp.reconnect",
    "sftp.switchProfile",
  ]);

  server.send({ method: "initialized", params: {} });

  let actions = [];
  for (let attempt = 0; attempt < 10 && actions.length === 0; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 20));
    actions = await server.request("textDocument/codeAction", {
      textDocument: { uri: pathToFileURL(filePath).href },
      range: {
        start: { line: 0, character: 0 },
        end: { line: 0, character: 0 },
      },
      context: { diagnostics: [] },
    });
  }

  assert.deepEqual(
    actions.map((action) => action.command),
    [
      "sftp.upload",
      "sftp.download",
      "sftp.diff",
      "sftp.deleteRemote",
      "sftp.uploadFolder",
      "sftp.downloadFolder",
      "sftp.sync",
      "sftp.syncRemote",
      "sftp.reconnect",
    ],
  );

  const configPath = path.join(workspace, ".zed", "sftp.json");
  const config = JSON.parse(fs.readFileSync(configPath));
  config.profiles = { dev: { context: "src" }, prod: {} };
  config.defaultProfile = "dev";
  const content = JSON.stringify(config);
  fs.writeFileSync(configPath, content);
  const menu = () => server.request("textDocument/codeAction", {
    textDocument: { uri: pathToFileURL(filePath).href },
    range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
    context: { diagnostics: [] },
  });
  const [switchAction] = await menu();
  assert.equal(switchAction.title, "SFTP: Switch from dev to prod");
  await server.request("workspace/executeCommand", switchAction);
  const prodActions = await menu();
  assert.ok(prodActions.some(action => action.command === "sftp.upload"));
  assert.equal(prodActions.at(-1).title, "SFTP: Switch from prod to dev");
  assert.equal(fs.readFileSync(configPath, "utf8"), content);

  await server.request("shutdown");
  server.send({ method: "exit" });
});

test("download commands ask before overwriting and stop when the user cancels", async (t) => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "zed-sftp-confirm-"));
  fs.mkdirSync(path.join(workspace, ".zed"));
  // Port 1 di localhost ditolak seketika, jadi download yang benar-benar berjalan langsung gagal.
  fs.writeFileSync(
    path.join(workspace, ".zed", "sftp.json"),
    JSON.stringify({ host: "127.0.0.1", port: 1, username: "u", password: "p", remotePath: "/r", connectTimeout: 1500 }),
  );
  const filePath = path.join(workspace, "index.php");
  fs.writeFileSync(filePath, "local");

  let answer = { title: "Cancel" };
  const messages = [];
  const server = startServer({
    onRequest: (message) => {
      if (message.method !== "window/showMessageRequest") return null;
      messages.push(message.params);
      return /^Download/.test(message.params.message) ? answer : null;
    },
  });
  // vscode-languageserver juga mengirim showErrorMessage sebagai showMessageRequest.
  const prompts = () => messages.filter((m) => /^Download/.test(m.message));
  const failures = () => messages.filter((m) => /^Command failed/.test(m.message));
  t.after(() => {
    server.child.kill();
    fs.rmSync(workspace, { recursive: true, force: true });
  });

  await server.request("initialize", { processId: null, rootUri: pathToFileURL(workspace).href, capabilities: {} });
  server.send({ method: "initialized", params: {} });
  await new Promise((resolve) => setTimeout(resolve, 50));

  await server.request("workspace/executeCommand", { command: "sftp.download", arguments: [filePath] });
  assert.equal(prompts().length, 1);
  assert.match(prompts()[0].message, /Download file "index.php".*overwritten/);
  assert.deepEqual(prompts()[0].actions.map((action) => action.title), ["Download", "Cancel"]);
  assert.equal(fs.readFileSync(filePath, "utf8"), "local");
  assert.equal(failures().length, 0);

  answer = { title: "Download" };
  await server.request("workspace/executeCommand", { command: "sftp.downloadFolder", arguments: [workspace] });
  assert.equal(prompts().length, 2);
  assert.match(prompts()[1].message, /Download folder/);
  assert.equal(failures().length, 1, "a confirmed download must reach the transfer");

  await server.request("workspace/executeCommand", { command: "sftp.upload", arguments: [filePath] });
  assert.equal(prompts().length, 2, "uploads must not prompt");
  assert.equal(failures().length, 2);

  await server.request("shutdown");
  server.send({ method: "exit" });
});

test("delete remote asks first and folder transfers report progress", async (t) => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "zed-sftp-progress-"));
  fs.mkdirSync(path.join(workspace, ".zed"));
  fs.writeFileSync(
    path.join(workspace, ".zed", "sftp.json"),
    JSON.stringify({ host: "127.0.0.1", port: 1, username: "u", password: "p", remotePath: "/r", connectTimeout: 1500 }),
  );
  const filePath = path.join(workspace, "index.php");
  fs.writeFileSync(filePath, "local");

  const messages = [];
  const server = startServer({
    onRequest: (message) => {
      if (message.method === "window/showMessageRequest") {
        messages.push(message.params);
        return /^Delete/.test(message.params.message) ? { title: "Cancel" } : null;
      }
      return null;
    },
  });
  t.after(() => {
    server.child.kill();
    fs.rmSync(workspace, { recursive: true, force: true });
  });

  await server.request("initialize", {
    processId: null,
    rootUri: pathToFileURL(workspace).href,
    capabilities: { window: { workDoneProgress: true } },
  });
  server.send({ method: "initialized", params: {} });
  await new Promise((resolve) => setTimeout(resolve, 50));

  await server.request("workspace/executeCommand", { command: "sftp.deleteRemote", arguments: [filePath] });
  assert.equal(messages.length, 1, "a cancelled delete must not reach the transfer");
  assert.match(messages[0].message, /^Delete "index.php" from the server\? The local file is kept/);
  assert.deepEqual(messages[0].actions.map((action) => action.title), ["Delete", "Cancel"]);

  await server.request("workspace/executeCommand", { command: "sftp.sync" });
  const kinds = server.notifications.filter((n) => n.method === "$/progress").map((n) => n.params.value.kind);
  assert.deepEqual(kinds, ["begin", "end"], "progress must end even when the transfer fails");
  assert.ok(messages.some((m) => /^Command failed/.test(m.message)));

  await server.request("shutdown");
  server.send({ method: "exit" });
});
