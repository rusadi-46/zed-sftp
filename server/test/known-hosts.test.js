const assert = require("node:assert/strict");
const { createHmac } = require("node:crypto");
const test = require("node:test");

const { checkHostKey, hostKeyAlgorithms } = require("../dist/known-hosts");

const keyA = Buffer.from("host-key-a");
const keyB = Buffer.from("host-key-b");
const b64 = (key) => key.toString("base64");

function hashed(host, salt = Buffer.from("0123456789abcdefghij")) {
  const hash = createHmac("sha1", salt).update(host).digest("base64");
  return `|1|${salt.toString("base64")}|${hash}`;
}

test("plain, bracketed-port, and hashed entries match the presented key", () => {
  const known = [
    `# comment\nexample.com ssh-ed25519 ${b64(keyA)}\n`,
    `[example.com]:2222 ssh-ed25519 ${b64(keyB)}\n${hashed("10.0.0.5")} ecdsa-sha2-nistp256 ${b64(keyA)}\n`,
  ];

  assert.equal(checkHostKey(known, ["example.com"], 22, keyA), "match");
  assert.equal(checkHostKey(known, ["example.com"], 2222, keyB), "match");
  assert.equal(checkHostKey(known, ["10.0.0.5"], 22, keyA), "match");
});

test("a known host presenting a different key is a mismatch, an unlisted host is unknown", () => {
  const known = [`example.com,192.168.1.10 ssh-ed25519 ${b64(keyA)}\n`];

  assert.equal(checkHostKey(known, ["192.168.1.10"], 22, keyB), "mismatch");
  assert.equal(checkHostKey(known, ["example.com"], 2222, keyA), "unknown", "port 2222 is a separate host entry");
  assert.equal(checkHostKey(known, ["other.com"], 22, keyA), "unknown");
  assert.equal(checkHostKey([], ["example.com"], 22, keyA), "unknown");
});

test("wildcards, negation, revoked keys, and cert-authority lines follow OpenSSH semantics", () => {
  const known = [
    `*.example.com,!secret.example.com ssh-ed25519 ${b64(keyA)}\n` +
      `@revoked * ssh-ed25519 ${b64(keyB)}\n` +
      `@cert-authority *.corp ssh-ed25519 ${b64(keyA)}\n`,
  ];

  assert.equal(checkHostKey(known, ["web.example.com"], 22, keyA), "match");
  assert.equal(checkHostKey(known, ["WEB.EXAMPLE.COM"], 22, keyA), "match");
  assert.equal(checkHostKey(known, ["secret.example.com"], 22, keyA), "unknown");
  assert.equal(checkHostKey(known, ["web.example.com"], 22, keyB), "revoked");
  assert.equal(checkHostKey(known, ["db.corp"], 22, keyA), "unknown", "CA entries do not trust plain keys");
});

test("host key algorithms put the known key types first", () => {
  const known = [`example.com ssh-rsa ${b64(keyA)}\nother.com ssh-ed25519 ${b64(keyB)}\n`];

  const algorithms = hostKeyAlgorithms(known, ["example.com"], 22);
  assert.deepEqual(algorithms.slice(0, 3), ["rsa-sha2-512", "rsa-sha2-256", "ssh-rsa"]);
  assert.ok(algorithms.includes("ssh-ed25519"));
  assert.equal(new Set(algorithms).size, algorithms.length);
  assert.equal(hostKeyAlgorithms([], ["example.com"], 22)[0], "ssh-ed25519");
});
