const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");

const { parseArgs } = require("../dist/cli");

const root = path.resolve("/workspace");

test("resolves file paths relative to the workspace root", () => {
  const args = parseArgs(["upload", root, "src/index.php", "--profile=staging"]);
  assert.deepEqual(args, {
    command: "upload",
    workspaceRoot: root,
    target: path.join(root, "src/index.php"),
    profile: "staging",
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
