const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");

const { Explorer } = require("../dist/explorer");

const LOCAL = path.join(path.sep, "work", "site");

function fakeRemote(overrides = {}) {
  const tree = {
    "/srv": [
      { name: "index.php", type: "-", size: 2048, modifyTime: Date.UTC(2026, 10, 30, 8, 0) },
      { name: "app", type: "d", size: 0, modifyTime: 0 },
      { name: "sftp.json", type: "-", size: 10, modifyTime: 0 },
      { name: "../evil", type: "-", size: 1, modifyTime: 0 },
    ],
    "/srv/app": [
      { name: "Kernel.php", type: "-", size: 10, modifyTime: 0 },
      { name: "Http", type: "d", size: 0, modifyTime: 0 },
    ],
    "/srv/app/Http": [],
  };
  const calls = [];
  const localFiles = new Set(overrides.localFiles ?? []);
  const deps = {
    title: "SFTP example.com",
    remoteRoot: "/srv",
    localRoot: LOCAL,
    list: async (dir) => {
      calls.push(["list", dir]);
      if (!tree[dir]) throw new Error(`No such directory: ${dir}`);
      return tree[dir];
    },
    isIgnored: (localPath) => path.basename(localPath) === "sftp.json",
    localExists: (localPath) => localFiles.has(localPath),
    download: async (localPath, isDirectory) => { calls.push(["download", localPath, isDirectory]); },
    upload: async (localPath, isDirectory) => { calls.push(["upload", localPath, isDirectory]); },
    deleteRemote: async (localPath) => { calls.push(["delete", localPath]); },
    diff: async (localPath) => { calls.push(["diff", localPath]); },
    open: async (localPath) => { calls.push(["open", localPath]); },
    ...overrides.deps,
  };
  return { deps, calls, tree };
}

const key = (sequence, name = sequence) => ({ sequence, name });
const ENTER = { name: "return" };
const names = (explorer) => explorer.rows.map((row) => row.name);
const select = (explorer, name) => { explorer.selected = explorer.rows.findIndex((row) => row.name === name); };

test("lists folders first, hides unsafe names, and only shows .. below the root", async () => {
  const { deps } = fakeRemote();
  const explorer = new Explorer(deps);
  await explorer.load();

  assert.deepEqual(names(explorer), ["app", "index.php", "sftp.json"]);
  assert.match(explorer.message, /Hidden 1 entries with unsafe names/);

  await explorer.handleKey(ENTER);
  assert.equal(explorer.cwd, "/srv/app");
  assert.deepEqual(names(explorer), ["..", "Http", "Kernel.php"]);
});

test("navigation moves within bounds and back returns to the folder it came from", async () => {
  const { deps } = fakeRemote();
  const explorer = new Explorer(deps);
  await explorer.load();

  await explorer.handleKey(key("k"));
  assert.equal(explorer.selected, 0);
  await explorer.handleKey(key("j"));
  await explorer.handleKey({ name: "down" });
  await explorer.handleKey({ name: "down" });
  assert.equal(explorer.selected, 2);

  select(explorer, "app");
  await explorer.handleKey(key("l"));
  assert.equal(explorer.rows[explorer.selected].name, "..");
  select(explorer, "Http");
  await explorer.handleKey(ENTER);
  assert.equal(explorer.cwd, "/srv/app/Http");
  await explorer.handleKey(key("h"));
  assert.equal(explorer.cwd, "/srv/app");
  assert.equal(explorer.rows[explorer.selected].name, "Http");
  await explorer.handleKey({ name: "backspace" });
  await explorer.handleKey({ name: "left" });
  assert.equal(explorer.cwd, "/srv", "cannot go above the remote root");
});

test("opening a file downloads it to the mapped local path and opens it, asking first if it exists", async () => {
  const existing = path.join(LOCAL, "app", "Kernel.php");
  const { deps, calls } = fakeRemote({ localFiles: [existing] });
  const explorer = new Explorer(deps, "/srv");
  await explorer.load();

  select(explorer, "index.php");
  await explorer.handleKey(ENTER);
  assert.deepEqual(calls.slice(-2), [["download", path.join(LOCAL, "index.php"), false], ["open", path.join(LOCAL, "index.php")]]);
  assert.equal(explorer.message, "Opened index.php");

  await explorer.load("/srv/app");
  select(explorer, "Kernel.php");
  const before = calls.length;
  await explorer.handleKey(ENTER);
  assert.match(explorer.render(80, 20).at(-1), /Overwrite local Kernel.php .* \[y\/N\]/);
  await explorer.handleKey(key("n"));
  assert.equal(calls.length, before, "declining must not download");
  assert.equal(explorer.message, "Cancelled");

  await explorer.handleKey(ENTER);
  await explorer.handleKey(key("y"));
  assert.deepEqual(calls.slice(-2), [["download", existing, false], ["open", existing]]);
});

test("folder download, upload, diff, and delete map to local paths with the right safeguards", async () => {
  const local = (...parts) => path.join(LOCAL, ...parts);
  const { deps, calls } = fakeRemote({ localFiles: [local("index.php"), local("app")] });
  const explorer = new Explorer(deps);
  await explorer.load();

  select(explorer, "app");
  await explorer.handleKey(key("D", "d"));
  await explorer.handleKey(key("y"));
  assert.deepEqual(calls.at(-1), ["download", local("app"), true]);

  await explorer.handleKey(key("u"));
  assert.deepEqual(calls.at(-1), ["upload", local("app"), true]);

  await explorer.handleKey(key("x"));
  assert.equal(explorer.message, "Deleting folders is not supported");

  await explorer.handleKey(key("d"));
  assert.equal(explorer.message, "Diff works on files only");

  select(explorer, "index.php");
  await explorer.handleKey(key("d"));
  assert.deepEqual(calls.at(-1), ["diff", local("index.php")]);

  await explorer.handleKey(key("x"));
  assert.match(explorer.render(80, 20).at(-1), /Delete index.php from the server\? The local file is kept\. \[y\/N\]/);
  await explorer.handleKey(key("y"));
  assert.deepEqual(calls.slice(-2), [["delete", local("index.php")], ["list", "/srv"]]);
  assert.equal(explorer.message, "Deleted index.php");
});

test("ignored entries are marked and protected, missing local copies are reported", async () => {
  const { deps, calls } = fakeRemote();
  const explorer = new Explorer(deps);
  await explorer.load();
  const count = calls.length;

  select(explorer, "sftp.json");
  assert.ok(explorer.render(80, 20).some((line) => /sftp\.json  \(ignored\)/.test(line)));
  for (const k of [ENTER, key("D", "d"), key("x"), key("u")]) {
    await explorer.handleKey(k);
    assert.equal(explorer.message, "sftp.json is ignored by sftp.json");
  }

  select(explorer, "index.php");
  await explorer.handleKey(key("u"));
  assert.equal(explorer.message, "No local copy of index.php to upload");
  await explorer.handleKey(key("d"));
  assert.equal(explorer.message, "No local copy of index.php to compare");
  assert.equal(calls.length, count);
});

test("errors are shown in the status line and Ctrl+C quits even while busy", async () => {
  let release;
  const { deps } = fakeRemote({
    deps: {
      download: () => new Promise((resolve, reject) => { release = () => reject(new Error("Permission denied")); }),
    },
  });
  const explorer = new Explorer(deps);
  await explorer.load();
  select(explorer, "index.php");

  const pending = explorer.handleKey(ENTER);
  assert.equal(explorer.busy, true);
  assert.match(explorer.render(80, 20).at(-1), /Downloading index.php…/);
  await explorer.handleKey(key("j"));
  assert.equal(explorer.rows[explorer.selected].name, "index.php", "keys are ignored while busy");
  await explorer.handleKey({ name: "c", ctrl: true, sequence: "\u0003" });
  assert.equal(explorer.done, true);

  release();
  await pending;
  assert.equal(explorer.message, "Error: Permission denied");
});

test("render fits the terminal and scrolls to keep the selection visible", async () => {
  const many = Array.from({ length: 50 }, (_, i) => ({ name: `file${String(i).padStart(2, "0")}.txt`, type: "-", size: 5, modifyTime: 0 }));
  const { deps } = fakeRemote({ deps: { list: async () => many } });
  const explorer = new Explorer(deps);
  await explorer.load();

  await explorer.handleKey({ name: "end" });
  const lines = explorer.render(40, 15);
  assert.equal(lines.length, 15);
  assert.ok(lines.every((line) => line.replace(/\x1b\[[0-9;]*m/g, "").length <= 40));
  assert.ok(lines.some((line) => line.includes("\x1b[7m") && line.includes("file49.txt")));
  assert.ok(!lines.some((line) => line.includes("file00.txt")));
});
