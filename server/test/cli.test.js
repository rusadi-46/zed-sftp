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
