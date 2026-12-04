// Makes looping "camera" files from portraits, for browser smoke tests with a fake webcam:
//   node test/fakecam.mjs <folder with .jpg> <output folder>
// Each portrait is cropped 4:3 around its face (face about a third of the width) and written
// as a 640x480 .mjpeg. Chromium: --use-fake-device-for-media-stream --use-file-for-fake-video-capture=<file>
import * as ort from "onnxruntime-web";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Engine, createSession } from "../../../shared/face-engine/engine.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const [dir, outDir] = process.argv.slice(2);
if (!dir || !outDir) { console.error("usage: node test/fakecam.mjs <portraits> <out>"); process.exit(1); }
mkdirSync(outDir, { recursive: true });

const py = `
import sys, json
from PIL import Image
path, out, box = sys.argv[1], sys.argv[2], json.loads(sys.argv[3])
im = Image.open(path).convert('RGB')
cx, cy, fw = box
cw = fw * 3.0
ch = cw * 3 / 4
x0, y0 = cx - cw / 2, cy - ch / 2
crop = im.crop((int(x0), int(y0), int(x0 + cw), int(y0 + ch))).resize((640, 480), Image.LANCZOS)
import io
b = io.BytesIO(); crop.save(b, 'JPEG', quality=92)
open(out, 'wb').write(b.getvalue() * 150)
`;

globalThis.fetch = async (u) => new Response(readFileSync(String(u).slice(7)));
ort.env.wasm.numThreads = 1;
const engine = new Engine(ort);
engine.setDetector((await createSession(ort, "file://" + join(root, "models/yunet.onnx"), "wasm")).session);

for (const f of readdirSync(dir).filter((x) => /\.jpe?g$/i.test(x))) {
  const raw = execFileSync("python3", ["-I", "-c", "import sys\nfrom PIL import Image\nim=Image.open(sys.argv[1]).convert('RGBA')\nsys.stdout.buffer.write(bytes(str(im.width)+' '+str(im.height)+'\\n','ascii')+im.tobytes())", join(dir, f)], { maxBuffer: 1 << 28 });
  const nl = raw.indexOf(10);
  const [width, height] = raw.subarray(0, nl).toString().split(" ").map(Number);
  const pic = { width, height, data: new Uint8ClampedArray(raw.subarray(nl + 1)) };
  const [face] = await engine.detect(pic);
  if (!face) { console.log(f, "no face"); continue; }
  const box = [face.x + face.w / 2, face.y + face.h / 2, face.w];
  execFileSync("python3", ["-I", "-c", py, join(dir, f), join(outDir, f.replace(/\.jpe?g$/i, ".mjpeg")), JSON.stringify(box)]);
  console.log(f, "->", f.replace(/\.jpe?g$/i, ".mjpeg"));
}
