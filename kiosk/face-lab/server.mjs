// Tiny static server for the face lab. http://localhost:5190 works for the camera.
// For a phone, serve https: FACE_LAB_CERT=/path/cert.pem FACE_LAB_KEY=/path/key.pem node server.mjs
import { createServer as httpServer } from "node:http";
import { createServer as httpsServer } from "node:https";
import { createReadStream, readFileSync, statSync } from "node:fs";
import { extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { networkInterfaces } from "node:os";

const here = fileURLToPath(new URL(".", import.meta.url));
const PORT = Number(process.env.PORT || 5190);
const roots = [
  ["/vendor/ort/", join(here, "node_modules/onnxruntime-web/dist")],
  ["/vendor/mediapipe/", join(here, "node_modules/@mediapipe/tasks-vision")],
  ["/models/", join(here, "models")],
  ["/", join(here, "public")],
];
const types = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css",
  ".json": "application/json", ".wasm": "application/wasm", ".task": "application/octet-stream", ".onnx": "application/octet-stream", ".svg": "image/svg+xml",
};

// The engine is shared with the portal; the page still asks for it at /js/engine.js.
const shared = { "/js/engine.js": resolve(here, "../../shared/face-engine/engine.js") };

function handler(req, res) {
  const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
  let target = shared[path];
  if (!target) {
    const [prefix, root] = roots.find(([p]) => path.startsWith(p));
    const file = resolve(root, normalize(path.slice(prefix.length) || "index.html"));
    if (!file.startsWith(root)) { res.writeHead(403).end("no"); return; }
    target = file;
  }
  try { if (statSync(target).isDirectory()) target = join(target, "index.html"); } catch { res.writeHead(404).end("not found"); return; }
  const size = statSync(target).size;
  res.writeHead(200, {
    "Content-Type": types[extname(target)] || "application/octet-stream",
    "Content-Length": size,
    // lets the model runner use several processor threads
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Embedder-Policy": "require-corp",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Cache-Control": extname(target) === ".onnx" ? "max-age=3600" : "no-store",
  });
  createReadStream(target).pipe(res);
}

const secure = process.env.FACE_LAB_CERT && process.env.FACE_LAB_KEY;
const server = secure
  ? httpsServer({ cert: readFileSync(process.env.FACE_LAB_CERT), key: readFileSync(process.env.FACE_LAB_KEY) }, handler)
  : httpServer(handler);
server.listen(PORT, "0.0.0.0", () => {
  const scheme = secure ? "https" : "http";
  console.log(`Face lab: ${scheme}://localhost:${PORT}`);
  for (const list of Object.values(networkInterfaces())) for (const a of list || []) if (a.family === "IPv4" && !a.internal) console.log(`  on the network: ${scheme}://${a.address}:${PORT}${secure ? "" : "  (camera needs https here)"}`);
});
