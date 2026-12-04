import test from "node:test";
import assert from "node:assert/strict";
import { similarityFit, alignFace, nms, decodeYuNet, headTurn, l2, cosine, TEMPLATE_112, DETECT_SIZE } from "../../../shared/face-engine/engine.js";
import { scorePeople, decide, Stabiliser, classify, summarise } from "../public/js/match.js";

const unit = (...v) => l2(Float32Array.from(v));

test("similarityFit recovers a known turn, scale and shift", () => {
  const src = TEMPLATE_112;
  const a = 1.5 * Math.cos(0.3), b = 1.5 * Math.sin(0.3);
  const dst = src.map(([x, y]) => [a * x - b * y + 20, b * x + a * y - 7]);
  const fit = similarityFit(src, dst);
  assert.ok(Math.abs(fit.a - a) < 1e-9 && Math.abs(fit.b - b) < 1e-9);
  assert.ok(Math.abs(fit.tx - 20) < 1e-9 && Math.abs(fit.ty + 7) < 1e-9);
});

test("alignFace puts a face that is already in place back unchanged", () => {
  const w = 112, h = 112;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) { data[i * 4] = i % 251; data[i * 4 + 1] = 90; data[i * 4 + 2] = 30; data[i * 4 + 3] = 255; }
  const lm = TEMPLATE_112.flat();
  const out = alignFace({ data, width: w, height: h }, lm);
  for (const i of [0, 500, 6000, 12000]) assert.ok(Math.abs(out[i * 4] - data[i * 4]) <= 1);
});

test("nms keeps the best of overlapping faces and both of separate ones", () => {
  const f = (x, score) => ({ x, y: 0, w: 100, h: 100, score, lm: [] });
  const kept = nms([f(0, 0.8), f(10, 0.9), f(400, 0.7)], 0.3);
  assert.deepEqual(kept.map((k) => k.score), [0.9, 0.7]);
});

test("decodeYuNet reads one planted face", () => {
  const out = {};
  for (const s of [8, 16, 32]) {
    const n = (DETECT_SIZE / s) ** 2;
    out[`cls_${s}`] = new Float32Array(n); out[`obj_${s}`] = new Float32Array(n);
    out[`bbox_${s}`] = new Float32Array(n * 4); out[`kps_${s}`] = new Float32Array(n * 10);
  }
  const cols = DETECT_SIZE / 16, r = 10, c = 20, i = r * cols + c;
  out.cls_16[i] = 0.9; out.obj_16[i] = 0.9;
  out.bbox_16.set([0.5, 0.5, Math.log(4), Math.log(5)], i * 4);
  const [face] = decodeYuNet(out);
  assert.ok(Math.abs(face.x - ((c + 0.5) * 16 - 32)) < 1e-4 && Math.abs(face.w - 64) < 1e-4 && Math.abs(face.h - 80) < 1e-4);
  assert.equal(decodeYuNet(out, { scoreThreshold: 0.95 }).length, 0);
});

test("headTurn is 0.5 when the nose is between the eyes", () => {
  assert.equal(headTurn([0, 0, 10, 0, 5, 5, 0, 9, 10, 9]), 0.5);
  assert.ok(headTurn([0, 0, 10, 0, 1, 5, 0, 9, 10, 9]) < 0.2);
});

const people = [
  { id: "a", name: "Asha", templates: { m: [unit(1, 0, 0), unit(0.9, 0.1, 0)] } },
  { id: "b", name: "Bala", templates: { m: [unit(0, 1, 0)] } },
  { id: "c", name: "Chitra", templates: { other: [unit(0, 0, 1)] } },
];

test("scorePeople ranks people and ignores those without this model", () => {
  const rows = scorePeople(unit(1, 0.05, 0), people, "m");
  assert.deepEqual(rows.map((r) => r.name), ["Asha", "Bala"]);
  assert.ok(rows[0].score > 0.99);
});

test("decide: match, unknown, and look-alike", () => {
  const rule = { threshold: 0.5, margin: 0.1 };
  assert.equal(decide(scorePeople(unit(1, 0, 0), people, "m"), rule).kind, "match");
  assert.equal(decide(scorePeople(unit(0, 0, 1), people, "m"), rule).kind, "unknown");
  const lookalike = [{ id: "a", name: "A", score: 0.8 }, { id: "b", name: "B", score: 0.75 }];
  assert.equal(decide(lookalike, rule).kind, "unsure");
  assert.equal(decide([], rule).kind, "unknown");
});

test("Stabiliser needs 3 of 5 and never switches people on one frame", () => {
  const m = (id) => ({ kind: "match", top: { id, name: id, score: 0.9 }, next: null, gap: 0.9 });
  const s = new Stabiliser(5, 3);
  assert.equal(s.push(m("a")).steady, false);
  assert.equal(s.push(m("a")).steady, false);
  assert.equal(s.push(m("a")).top.id, "a");
  s.push(m("b"));
  assert.equal(s.push(m("a")).top.id, "a");
  const v = s.push(m("b"));
  assert.equal(v.top.id, "a");
  const t = new Stabiliser(5, 3);
  for (const id of ["a", "b", "a", "b", "c"]) t.push(m(id));
  assert.equal(t.verdict().steady, false, "no one person reaches 3");
});

test("classify counts wrong-person marks, refusals and photos", () => {
  const match = (id) => ({ kind: "match", top: { id } });
  const none = { kind: "unknown", top: { id: "x" } };
  assert.equal(classify({ kind: "person", id: "a" }, match("a")), "correct");
  assert.equal(classify({ kind: "person", id: "a" }, match("b")), "wrong_person");
  assert.equal(classify({ kind: "person", id: "a" }, none), "handed_to_card");
  assert.equal(classify({ kind: "stranger" }, match("a")), "wrong_person");
  assert.equal(classify({ kind: "stranger" }, none), "correct_refusal");
  assert.equal(classify({ kind: "photo" }, match("a")), "photo_accepted");
  assert.equal(classify({ kind: "photo" }, none), "photo_refused");
});

test("summarise finds the score gap", () => {
  const logs = [
    { model: "m", outcome: "correct", truth: { kind: "person" }, genuineScore: 0.7, impostorScore: 0.2 },
    { model: "m", outcome: "correct", truth: { kind: "person" }, genuineScore: 0.6, impostorScore: 0.3 },
    { model: "m", outcome: "correct_refusal", truth: { kind: "stranger" }, genuineScore: null, impostorScore: 0.35 },
    { model: "z", outcome: "correct", truth: { kind: "person" }, genuineScore: 0.1, impostorScore: 0.9 },
  ];
  const s = summarise(logs, "m");
  assert.equal(s.attempts, 3);
  assert.equal(s.lowestRight, 0.6);
  assert.equal(s.highestWrong, 0.35);
  assert.equal(cosine(unit(1, 0), unit(0, 1)), 0);
});
