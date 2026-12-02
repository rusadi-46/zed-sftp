const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const { diffWithRemote } = require("../dist/diff");

test("diff downloads the remote copy to a temp folder and opens it against the local file", async (t) => {
  const localPath = path.join(path.sep, "workspace", "app", "index.php");
  let downloaded;
  const client = {
    downloadRemoteCopy: async (local, target) => {
      downloaded = { local, target };
      fs.writeFileSync(target, "remote");
    },
  };
  const opened = [];

  const remoteCopy = await diffWithRemote(client, localPath, async (...paths) => { opened.push(paths); });
  t.after(() => fs.rmSync(path.dirname(remoteCopy), { recursive: true, force: true }));

  assert.equal(downloaded.local, localPath);
  assert.equal(downloaded.target, remoteCopy);
  assert.equal(path.basename(remoteCopy), "index.php");
  assert.notEqual(path.dirname(remoteCopy), path.dirname(localPath));
  assert.equal(fs.readFileSync(remoteCopy, "utf8"), "remote");
  assert.deepEqual(opened, [[remoteCopy, localPath]]);
});

test("diff does not open a view when the remote download fails", async () => {
  const client = { downloadRemoteCopy: async () => { throw new Error("No such file"); } };
  let opened = false;

  await assert.rejects(
    diffWithRemote(client, "/workspace/missing.php", async () => { opened = true; }),
    /No such file/,
  );
  assert.equal(opened, false);
});
