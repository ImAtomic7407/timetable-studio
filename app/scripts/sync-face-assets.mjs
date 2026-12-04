// Puts the face models and the model runner where the portal can serve them:
//   public/models/  yunet.onnx, auraface.onnx   (git-ignored, 261 MB)
//   public/ort/     the runner's wasm files     (git-ignored)
// The models come from the Face Lab (cd kiosk/face-lab && npm run models); the runner from node_modules.
// Run again after `npm install` changes the runner version.
import { copyFileSync, constants, existsSync, mkdirSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const app = join(dirname(fileURLToPath(import.meta.url)), "..");
const lab = join(app, "..", "kiosk", "face-lab", "models");
const out = join(app, "public");

mkdirSync(join(out, "models"), { recursive: true });
mkdirSync(join(out, "ort"), { recursive: true });

let missing = false;
for (const f of ["yunet.onnx", "auraface.onnx"]) {
  const from = join(lab, f);
  if (!existsSync(from)) {
    console.error(`missing ${from} — run: cd kiosk/face-lab && npm run models`);
    missing = true;
    continue;
  }
  // A clone where the disk allows it, so 261 MB costs no extra space.
  copyFileSync(from, join(out, "models", f), constants.COPYFILE_FICLONE);
  console.log(`models/${f}`);
}

const dist = join(app, "node_modules", "onnxruntime-web", "dist");
for (const f of readdirSync(dist)) {
  if (/^ort-wasm-simd-threaded.*\.(mjs|wasm)$/.test(f)) {
    copyFileSync(join(dist, f), join(out, "ort", f));
    console.log(`ort/${f}`);
  }
}
if (missing) process.exit(1);
