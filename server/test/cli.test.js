require("./isolate-home");
const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");

const fs = require("node:fs");
const os = require("node:os");

const { parseArgs, run } = require("../dist/cli");

const root = path.resolve("/workspace");

test("resolves file paths relative to the workspace root", () => {
  const args = parseArgs(["upload", root, "src/index.php", "--profile=staging"]);
  assert.deepEqual(args, {
    command: "upload",
    workspaceRoot: root,
    target: path.join(root, "src/index.php"),
    profile: "staging",
    yes: false,
  });
});

test("sync does not require a path", () => {
  assert.equal(parseArgs(["sync", root]).target, root);
});

test("rejects unknown commands and options", () => {
  assert.throws(() => parseArgs(["delete", root, "a"]), /Usage/);
  assert.throws(() => parseArgs(["upload", root, "a", "--force"]), /Unknown option/);
});

test("rejects transfers without a path", () => {
  assert.throws(() => parseArgs(["download", root]), /requires a path/);
});

test("rejects paths outside the workspace", () => {
  assert.throws(() => parseArgs(["upload", root, "../etc/passwd"]), /outside the workspace/);
});

test("--yes and diff are accepted", () => {
  assert.equal(parseArgs(["download", root, "a.php", "--yes"]).yes, true);
  assert.equal(parseArgs(["diff", root, "a.php"]).command, "diff");
  assert.throws(() => parseArgs(["diff", root]), /requires a path/);
});

function workspaceWithConfig(t) {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "zed-sftp-cli-"));
  t.after(() => fs.rmSync(workspace, { recursive: true, force: true }));
  fs.mkdirSync(path.join(workspace, ".zed"));
  // Port 1 di localhost ditolak seketika, jadi transfer yang benar-benar dijalankan langsung gagal.
  fs.writeFileSync(
    path.join(workspace, ".zed", "sftp.json"),
    JSON.stringify({ host: "127.0.0.1", port: 1, username: "u", password: "p", remotePath: "/r", connectTimeout: 2000 }),
  );
  fs.writeFileSync(path.join(workspace, "index.php"), "local");
  return workspace;
}

test("download asks for confirmation and leaves the file alone when declined", async (t) => {
  const workspace = workspaceWithConfig(t);
  const questions = [];
  await run(parseArgs(["download", workspace, "index.php"]), {
    confirm: async (question) => { questions.push(question); return false; },
  });

  assert.equal(questions.length, 1);
  assert.match(questions[0], /Download file "index.php".*overwritten/);
  assert.equal(fs.readFileSync(path.join(workspace, "index.php"), "utf8"), "local");
});

test("confirmed or --yes downloads proceed to the transfer", async (t) => {
  const workspace = workspaceWithConfig(t);
  await assert.rejects(
    run(parseArgs(["download", workspace, "index.php"]), { confirm: async () => true }),
    /Failed to (download file|connect)/,
  );
  await assert.rejects(
    run(parseArgs(["download-folder", workspace, ".", "--yes"]), {
      confirm: async () => assert.fail("--yes must skip the prompt"),
    }),
    /Failed to (download folder|connect)/,
  );
});

test("sync-remote needs no path and delete-remote needs one", () => {
  assert.equal(parseArgs(["sync-remote", root]).target, root);
  assert.throws(() => parseArgs(["delete-remote", root]), /requires a path/);
});

test("delete-remote and sync-remote ask before running", async (t) => {
  const workspace = workspaceWithConfig(t);
  const questions = [];
  const confirm = async (question) => { questions.push(question); return false; };

  await run(parseArgs(["delete-remote", workspace, "index.php"]), { confirm });
  await run(parseArgs(["sync-remote", workspace]), { confirm });
  await assert.rejects(run(parseArgs(["sync", workspace]), { confirm }), /Failed to (sync folder|connect)/);

  assert.equal(questions.length, 2, "upload sync must not prompt");
  assert.match(questions[0], /Delete "index.php" from the server\? The local file is kept/);
  assert.match(questions[1], /Download all remote files/);
});

test("browse takes an optional start path and needs a reachable server", async (t) => {
  assert.equal(parseArgs(["browse", root]).target, root);
  assert.equal(parseArgs(["browse", root, "app"]).target, path.join(root, "app"));

  const workspace = workspaceWithConfig(t);
  let started = false;
  await assert.rejects(
    run(parseArgs(["browse", workspace]), { runTui: async () => { started = true; } }),
    /Failed to list \/r/,
  );
  assert.equal(started, false, "the explorer must not open when the first listing fails");
});

test("closing the terminal closes the connection before exiting", async () => {
  const { closeOnSignal } = require("../dist/cli");
  const exits = [];
  let closes = 0;
  const stop = closeOnSignal({ close: async () => { closes += 1; } }, (code) => exits.push(code));
  try {
    process.emit("SIGHUP", "SIGHUP");
    process.emit("SIGTERM", "SIGTERM");
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(closes, 1, "a second signal must not close twice");
    assert.deepEqual(exits, ["SIGHUP"]);
  } finally {
    stop();
  }
  assert.equal(process.listenerCount("SIGHUP"), 0, "handlers are removed after the command finishes");
});

test("a hanging close still exits after the timeout", async () => {
  const { closeOnSignal } = require("../dist/cli");
  const exits = [];
  const stop = closeOnSignal({ close: () => new Promise(() => {}) }, (code) => exits.push(code), 20);
  try {
    process.emit("SIGTERM", "SIGTERM");
    await new Promise((resolve) => setTimeout(resolve, 60));
    assert.deepEqual(exits, ["SIGTERM"]);
  } finally {
    stop();
  }
});
