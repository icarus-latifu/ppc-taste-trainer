import test from "node:test";
import assert from "node:assert/strict";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createStaticServer, resolveSafePath } from "../scripts/serve.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

test("resolveSafePath blocks traversal, encoded traversal and dotfiles", () => {
  assert.equal(resolveSafePath(ROOT, "/index.html"), resolve(ROOT, "index.html"));
  assert.equal(resolveSafePath(ROOT, "/"), ROOT);
  assert.equal(resolveSafePath(ROOT, "/app.js?v=2"), resolve(ROOT, "app.js"));
  assert.equal(resolveSafePath(ROOT, "/../secret.txt"), null);
  assert.equal(resolveSafePath(ROOT, "/%2e%2e/%2e%2e/etc/passwd"), null);
  assert.equal(resolveSafePath(ROOT, "/..%5c..%5cwindows"), null);
  assert.equal(resolveSafePath(ROOT, "/.git/config"), null);
  assert.equal(resolveSafePath(ROOT, "/%E0%A4%A"), null);
  assert.equal(resolveSafePath(ROOT, "/a%00b"), null);
});

test("static server serves files with correct MIME types and rejects traversal", async () => {
  const server = createStaticServer(ROOT);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const html = await fetch(`${base}/`);
    assert.equal(html.status, 200);
    assert.match(html.headers.get("content-type"), /text\/html/);
    const js = await fetch(`${base}/app.js`);
    assert.match(js.headers.get("content-type"), /text\/javascript/);
    const css = await fetch(`${base}/styles.css`);
    assert.match(css.headers.get("content-type"), /text\/css/);
    const traversal = await fetch(`${base}/..%2f..%2fpackage.json`);
    assert.equal(traversal.status, 403);
    const missing = await fetch(`${base}/nope.js`);
    assert.equal(missing.status, 404);
  } finally {
    await new Promise((r) => server.close(r));
  }
});
