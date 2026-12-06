// Zero-dependency static server for local development.
// Usage: node scripts/serve.mjs [port]   (defaults to 127.0.0.1:4173)
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2"
};

/**
 * Resolve a request path to a file inside root, or null when the path is
 * malformed, escapes root, or touches a dotfile (e.g. .git).
 */
export function resolveSafePath(root, urlPath) {
  let pathname;
  try {
    pathname = decodeURIComponent(String(urlPath).split(/[?#]/)[0]);
  } catch {
    return null;
  }
  if (pathname.includes("\0")) return null;
  const segments = pathname.split(/[\\/]+/).filter(Boolean);
  if (segments.some((s) => s === ".." || s.startsWith("."))) return null;
  const rootAbs = resolve(root);
  const target = resolve(rootAbs, ...segments);
  if (target !== rootAbs && !target.startsWith(rootAbs + sep)) return null;
  return target;
}

export function createStaticServer(root) {
  return createServer(async (req, res) => {
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { Allow: "GET, HEAD" }).end();
      return;
    }
    let filePath = resolveSafePath(root, req.url || "/");
    if (!filePath) {
      res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" }).end("Forbidden");
      return;
    }
    try {
      if ((await stat(filePath)).isDirectory()) filePath = resolve(filePath, "index.html");
      const body = await readFile(filePath);
      res.writeHead(200, {
        "Content-Type": MIME_TYPES[extname(filePath).toLowerCase()] || "application/octet-stream",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff"
      });
      res.end(req.method === "HEAD" ? undefined : body);
    } catch {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }).end("Not found");
    }
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const port = Number(process.argv[2] || process.env.PORT || 4173);
  createStaticServer(root).listen(port, "127.0.0.1", () => {
    console.log(`Serving ${root} at http://127.0.0.1:${port}/`);
  });
}
