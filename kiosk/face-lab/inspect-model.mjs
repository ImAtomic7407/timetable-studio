// Prints the inputs and outputs of an ONNX model: node inspect-model.mjs models/yunet.onnx
import * as ort from "onnxruntime-web";
import { readFileSync } from "node:fs";

const session = await ort.InferenceSession.create(readFileSync(process.argv[2]), { executionProviders: ["wasm"] });
const show = (m) => (m ?? []).map((x) => `${x.name} ${x.isTensor ? x.type : ""} [${(x.shape ?? []).join(",")}]`).join("\n  ");
console.log("inputs:\n  " + show(session.inputMetadata));
console.log("outputs:\n  " + show(session.outputMetadata));
