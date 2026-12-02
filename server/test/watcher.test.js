const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const { startWatcher } = require("../dist/watcher");

async function waitFor(condition, timeoutMs = 4000) {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeoutMs) throw new Error("Timed out waiting for watcher event");
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

function setup(t, overrides = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "zed-sftp-watch-"));
  fs.mkdirSync(path.join(root, "node_modules"));
  fs.writeFileSync(path.join(root, "existing.php"), "old");
  const events = [];
  const errors = [];
  const ready = new Promise((resolve) => {
    const watcher = startWatcher({
      root,
      files: "**/*.php",
      autoUpload: true,
      autoDelete: true,
      shouldIgnore: (filePath) => filePath.split(path.sep).includes("node_modules"),
      skipUpload: () => false,
      upload: async (filePath) => { events.push(["upload", path.relative(root, filePath)]); },
      deleteRemote: async (filePath) => { events.push(["delete", path.relative(root, filePath)]); },
      onError: (message) => errors.push(message),
      stabilityMs: 50,
      ...overrides,
    });
    t.after(async () => {
      await watcher.close();
      fs.rmSync(root, { recursive: true, force: true });
    });
    watcher.on("ready", resolve);
  });
  return { root, events, errors, ready };
}

test("watcher uploads matching changes and deletes removed files", async (t) => {
  const { root, events, errors, ready } = setup(t);
  await ready;

  assert.deepEqual(events, [], "existing files must not upload on start");
  fs.writeFileSync(path.join(root, "new.php"), "x");
  fs.writeFileSync(path.join(root, "style.css"), "x");
  fs.writeFileSync(path.join(root, "node_modules", "dep.php"), "x");
  await waitFor(() => events.length >= 1);
  fs.rmSync(path.join(root, "existing.php"));
  await waitFor(() => events.length >= 2);
  await new Promise((resolve) => setTimeout(resolve, 200));

  assert.deepEqual(events, [["upload", "new.php"], ["delete", "existing.php"]]);
  assert.deepEqual(errors, []);
});

test("watcher skips files handled by upload-on-save and reports transfer errors", async (t) => {
  const { root, events, errors, ready } = setup(t, {
    autoDelete: false,
    skipUpload: (filePath) => filePath.endsWith("open.php"),
    upload: async (filePath) => {
      events.push(["upload", path.basename(filePath)]);
      throw new Error("permission denied");
    },
  });
  await ready;

  fs.writeFileSync(path.join(root, "open.php"), "x");
  fs.writeFileSync(path.join(root, "closed.php"), "x");
  fs.rmSync(path.join(root, "existing.php"));
  await waitFor(() => errors.length >= 1);
  await new Promise((resolve) => setTimeout(resolve, 200));

  assert.deepEqual(events, [["upload", "closed.php"]]);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /Watcher failed to upload .*closed\.php: Error: permission denied/);
});
