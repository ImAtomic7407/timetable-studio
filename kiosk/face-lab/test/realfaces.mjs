// Real-photo check of the engine: node test/realfaces.mjs <folder of .jpg files>
// Needs python3 + Pillow only to turn pictures into raw pixels. Prints, per model,
// the score of every pair so a person can see same-person scores sit above different-person ones.
import * as ort from "onnxruntime-web";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Engine, createSession, RECOGNISERS, headTurn } from "../../../shared/face-engine/engine.js";
import { cosine } from "../../../shared/face-engine/engine.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const dir = process.argv[2];
const only = process.env.ONLY ? process.env.ONLY.split(",") : Object.keys(RECOGNISERS);
if (!dir) { console.error("usage: node test/realfaces.mjs <folder>"); process.exit(1); }

function loadPicture(path) {
  const py = "import sys,json\nfrom PIL import Image\nim=Image.open(sys.argv[1]).convert('RGBA')\nsys.stdout.buffer.write(json.dumps([im.width,im.height]).encode()+b'\\n'+im.tobytes())";
  const out = execFileSync("python3", ["-I", "-c", py, path], { maxBuffer: 1 << 28 });
  const nl = out.indexOf(10);
  const [width, height] = JSON.parse(out.subarray(0, nl).toString());
  return { width, height, data: new Uint8ClampedArray(out.subarray(nl + 1)) };
}

const fileUrl = (name) => join(root, "models", name);
ort.env.wasm.numThreads = 1;
const load = async (name) => (await createSession(ort, "file://" + fileUrl(name), "wasm")).session;
// node's fetch can't read file://, so read from disk directly
const origFetch = globalThis.fetch;
globalThis.fetch = async (u) => (String(u).startsWith("file://")
  ? new Response(readFileSync(String(u).slice(7)), { headers: { "content-length": String(readFileSync(String(u).slice(7)).length) } })
  : origFetch(u));

const engine = new Engine(ort);
engine.setDetector(await load("yunet.onnx"));
for (const key of only) engine.setRecogniser(key, await load(RECOGNISERS[key].file), "wasm");

const pics = readdirSync(dir).filter((f) => /\.(jpe?g|png)$/i.test(f)).sort();
const found = [];
for (const f of pics) {
  const pic = loadPicture(join(dir, f));
  const t0 = performance.now();
  const faces = await engine.detect(pic);
  const ms = Math.round(performance.now() - t0);
  console.log(`${f}: ${pic.width}x${pic.height}, ${faces.length} face(s) in ${ms} ms` + (faces[0] ? `, size ${Math.round(faces[0].w)}px, score ${faces[0].score.toFixed(2)}, turn ${headTurn(faces[0].lm).toFixed(2)}` : ""));
  if (faces[0]) found.push({ f, pic, face: faces[0] });
}
for (const key of only) {
  const t = [];
  for (const x of found) {
    const t0 = performance.now();
    t.push({ f: x.f, v: await engine.embed(key, x.pic, x.face), ms: Math.round(performance.now() - t0) });
  }
  console.log(`\n${key}: ${t.map((x) => x.ms + " ms").join(", ")} per face`);
  for (let i = 0; i < t.length; i++) for (let j = i + 1; j < t.length; j++) console.log(`  ${t[i].f} vs ${t[j].f}: ${cosine(t[i].v, t[j].v).toFixed(3)}`);
}
