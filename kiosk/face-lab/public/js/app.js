import * as ort from "/vendor/ort/ort.min.mjs";
import { Engine, createSession, RECOGNISERS, headTurn, cosine } from "./engine.js";
import { loadMesh, meshOf, meshReady, lines } from "./mesh.js";
import { scorePeople, decide, Stabiliser, classify, summarise, OUTCOME_TEXT } from "./match.js";
import { loadPeople, savePerson, removePerson, readJson, writeJson } from "./store.js";

ort.env.wasm.wasmPaths = "/vendor/ort/";
ort.env.wasm.numThreads = crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 2) : 1;

const $ = (id) => document.getElementById(id);
const fmt = (v) => (v == null ? "-" : v.toFixed(2));
const PROMPTS = [
  "Look straight at the camera",
  "Turn your head a little to the left",
  "Turn your head a little to the right",
  "Lift your chin slightly",
  "Relax your face, a small smile is fine",
];
const BAD_OUTCOMES = new Set(["wrong_person", "photo_accepted"]);

// ------------------------------------------------------------------ state
const engine = new Engine(ort);
const settings = Object.assign(
  { model: "sface", chose: false, track: "outline", minFace: 0.1, dots: 4, samples: 5, provider: "wasm", threshold: { sface: RECOGNISERS.sface.threshold, aura: RECOGNISERS.aura.threshold }, margin: 0.06 },
  readJson("faceLab.settings", {}),
);
let logs = readJson("faceLab.logs", []);
let people = [];
let camOn = false;
let busy = true; // true while models (re)load
const stabs = {}; // one 3-of-5 agreement window per model
const stabOf = (k) => (stabs[k] ||= new Stabiliser(5, 3));
const resetStab = () => Object.values(stabs).forEach((s) => s.reset());
let meshPts = null; // 478 points of the main face for drawing, or null
let meshState = "idle"; // idle | loading | ready | missing
let seen = null; // size of the main face in the newest picture: {w, pic}
let latest = null; // newest picture: {per: {model: {rows, verdict, ms, ready}}, ready}
let cap = null; // registration in progress
let burst = null;
const timing = { find: 0, fps: 0 };
const timings = {}; // smoothed ms per face, by model
const status = {};

// ------------------------------------------------------------------ models
const MODEL_ROWS = [
  { key: "yunet", label: "Face finder", file: "yunet.onnx" },
  { key: "sface", label: RECOGNISERS.sface.label, file: RECOGNISERS.sface.file },
  { key: "aura", label: RECOGNISERS.aura.label, file: RECOGNISERS.aura.file },
];

function setStatus(key, s) {
  status[key] = s;
  const ul = $("loads");
  ul.replaceChildren(...MODEL_ROWS.map((m) => {
    const st = status[m.key] || { state: "waiting" };
    const li = document.createElement("li");
    li.dataset.state = st.state;
    const name = document.createElement("span");
    name.textContent = m.label;
    const state = document.createElement("span");
    state.className = "state";
    state.textContent = st.state === "loading" ? `Loading ${Math.round((st.pct || 0) * 100)}%`
      : st.state === "ready" ? `Ready · ${st.note}` : st.state === "failed" ? st.note : "Waiting";
    const meter = document.createElement("span");
    meter.className = "meter";
    const bar = document.createElement("i");
    bar.style.width = st.state === "ready" ? "100%" : `${Math.round((st.pct || 0) * 100)}%`;
    meter.append(bar);
    li.append(name, state, meter);
    return li;
  }));
  fillModelSelect();
}

async function loadModel(key, provider) {
  const row = MODEL_ROWS.find((m) => m.key === key);
  setStatus(key, { state: "loading", pct: 0 });
  try {
    const { session, provider: used } = await createSession(ort, `/models/${row.file}`, key === "yunet" ? "wasm" : provider, (pct) => setStatus(key, { state: "loading", pct }));
    if (key === "yunet") engine.setDetector(session); else engine.setRecogniser(key, session, used);
    setStatus(key, { state: "ready", note: used === "webgpu" ? "graphics chip" : "processor" });
    return true;
  } catch (e) {
    console.error(key, e);
    setStatus(key, { state: "failed", note: String(e.message).includes("404") ? "Not downloaded: run npm run models" : "Could not start" });
    return false;
  }
}

async function loadEverything() {
  await loadModel("yunet", "wasm");
  await loadModel("sface", settings.provider);
  busy = false;
  renderVerdict();
  await loadModel("aura", settings.provider);
}

async function reloadRecognisers() {
  busy = true;
  resetStab();
  for (const k of Object.keys(RECOGNISERS)) {
    if (engine.recognisers[k]) { delete engine.recognisers[k]; await loadModel(k, settings.provider); }
  }
  busy = false;
}

function fillModelSelect() {
  const sel = $("model");
  const loaded = Object.keys(RECOGNISERS).filter((k) => engine.recognisers[k]);
  const ready = loaded.length > 1 ? ["both", ...loaded] : loaded;
  if (ready.join() === [...sel.options].map((o) => o.value).join()) return;
  sel.replaceChildren(...ready.map((k) => new Option(k === "both" ? "Compare both (same picture, side by side)" : RECOGNISERS[k].label, k)));
  if (ready.includes("both") && !settings.chose) settings.model = "both";
  if (!ready.includes(settings.model)) settings.model = ready[0] || "sface";
  sel.value = settings.model;
  syncSliders();
}

// ------------------------------------------------------------------ camera
const cam = $("cam"), overlay = $("overlay"), wrap = $("videoWrap");
const frame = document.createElement("canvas");
const frameCtx = frame.getContext("2d", { willReadFrequently: true });

async function startCamera() {
  $("camStart").disabled = true;
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error("insecure"), { name: "Insecure" });
    const stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1920 }, height: { ideal: 1080 }, facingMode: "user" }, audio: false });
    cam.srcObject = stream;
    await cam.play();
    wrap.style.setProperty("--ar", `${cam.videoWidth} / ${cam.videoHeight}`);
    overlay.width = cam.videoWidth;
    overlay.height = cam.videoHeight;
    wrap.dataset.on = "true";
    camOn = true;
  } catch (e) {
    $("camMsg").textContent = e.name === "NotAllowedError" ? "The camera is blocked. Allow it in the address bar, then try again."
      : e.name === "NotFoundError" ? "No camera was found on this computer."
      : e.name === "Insecure" ? "The camera only works on localhost or https."
      : "The camera could not start. Close other programs that use it, then try again.";
    $("camStart").textContent = "Try again";
  }
  $("camStart").disabled = false;
  renderVerdict();
}

function grab() {
  const w = Math.min(cam.videoWidth, 1920);
  const h = Math.round((cam.videoHeight * w) / cam.videoWidth);
  if (frame.width !== w || frame.height !== h) { frame.width = w; frame.height = h; }
  frameCtx.drawImage(cam, 0, 0, w, h);
  return frameCtx.getImageData(0, 0, w, h);
}

// ------------------------------------------------------------------ the loop
function checkFace(faces, pic) {
  if (!faces.length) return { state: "none" };
  const main = faces[0];
  const second = faces[1];
  if (second && second.w * second.h >= 0.35 * main.w * main.h) return { state: "multi", main };
  if (main.w < Math.max(80, pic.width * settings.minFace)) return { state: "far", main };
  const turn = headTurn(main.lm);
  const [lo, hi] = cap ? [0.2, 0.8] : [0.32, 0.68];
  if (turn < lo || turn > hi) return { state: "turned", main };
  return { state: "ok", main };
}

const peopleFor = (model) => people.filter((p) => p.templates?.[model]?.length);
const isBoth = () => settings.model === "both";
const peopleInView = () => (isBoth() ? people : peopleFor(settings.model));
const bannerModel = () => (isBoth() ? (engine.recognisers.aura ? "aura" : "sface") : settings.model);

async function tick() {
  if (!camOn || busy || !engine.detector || cam.readyState < 2) { setTimeout(tick, 250); return; }
  const t0 = performance.now();
  try {
    const pic = grab();
    const faces = await engine.detect(pic, { scoreThreshold: 0.7 });
    const t1 = performance.now();
    const check = checkFace(faces, pic);
    seen = faces.length ? { w: faces[0].w, pic: pic.width } : null;
    meshPts = null;
    if (settings.track !== "basic") {
      if (meshState === "idle") {
        meshState = "loading";
        loadMesh().then(() => { meshState = "ready"; syncSliders(); }, (e) => { console.warn("face mesh unavailable", e); meshState = "missing"; syncSliders(); });
        syncSliders();
      }
      if (meshReady() && check.main) {
        const m = meshOf(cam);
        const f = check.main, nose = m?.[1];
        // only use it when it is on the same face the finder picked
        if (nose && nose.x * pic.width >= f.x && nose.x * pic.width <= f.x + f.w && nose.y * pic.height >= f.y && nose.y * pic.height <= f.y + f.h) meshPts = m;
      }
    }
    let shown = { check, verdict: null };

    if (check.state === "ok") {
      if (cap && !cap.done) await captureStep(pic, check.main);
      else if (!cap) shown = await recogniseStep(pic, check.main, check);
    } else {
      resetStab();
      latest = null;
    }
    timing.find = smooth(timing.find, t1 - t0);
    const total = performance.now() - t0;
    timing.fps = smooth(timing.fps, 1000 / Math.max(total, 1));
    draw(check, shown.verdict);
    renderVerdict(check, shown.verdict);
    renderCompare();
    renderSpeed();
  } catch (e) {
    console.error(e);
  }
  setTimeout(tick, 0);
}

const smooth = (old, v) => (old ? old * 0.8 + v * 0.2 : v);

async function recogniseStep(pic, face, check) {
  const models = isBoth() ? Object.keys(RECOGNISERS).filter((k) => engine.recognisers[k]) : [settings.model];
  const per = {};
  for (const model of models) {
    if (!engine.recognisers[model] || !peopleFor(model).length) continue;
    const e0 = performance.now();
    const template = await engine.embed(model, pic, face);
    timings[model] = smooth(timings[model], performance.now() - e0);
    const rows = scorePeople(template, people, model);
    const decision = decide(rows, { threshold: settings.threshold[model], margin: settings.margin });
    const stab = stabOf(model);
    const verdict = stab.push(decision);
    per[model] = { rows, verdict, ms: timings[model], ready: stab.items.length >= stab.window };
  }
  const got = Object.values(per);
  if (!got.length) { resetStab(); latest = null; return { check, verdict: null, empty: true }; }
  latest = { per, ready: got.every((p) => p.ready), fw: Math.round(face.w), pw: pic.width };
  return { check, verdict: (per[bannerModel()] || got[0]).verdict };
}

async function captureStep(pic, face) {
  const now = performance.now();
  if (now - cap.last < 800) return;
  for (const key of Object.keys(engine.recognisers)) {
    const e0 = performance.now();
    cap.samples[key].push(await engine.embed(key, pic, face));
    timings[key] = smooth(timings[key], performance.now() - e0);
  }
  cap.last = performance.now();
  cap.n += 1;
  renderCapture();
  if (cap.n >= cap.total) finishCapture();
}

// ------------------------------------------------------------------ drawing and wording
const VERDICT_COLOUR = { ok: "#3ddc97", unsure: "#f2b84b", unknown: "#ff7a66", multi: "#ff7a66", move: "#f2b84b", idle: "#e8f0ea" };

function verdictText(check, verdict) {
  if (!camOn) return { kind: "idle", main: "Start the camera", sub: busy ? "The models are still loading." : "Then register a face on the Register tab." };
  if (busy) return { kind: "idle", main: "Loading the models", sub: "This takes a moment the first time." };
  if (cap && !cap.done) {
    if (check?.state === "ok") return { kind: "ok", main: `Capturing ${Math.min(cap.n + 1, cap.total)} of ${cap.total}`, sub: PROMPTS[cap.n % PROMPTS.length] };
  }
  switch (check?.state) {
    case "none": return { kind: "idle", main: "No face in view", sub: "Stand in front of the camera." };
    case "multi": return { kind: "multi", main: "More than one face", sub: "One person at a time. Nothing is marked." };
    case "far": return { kind: "move", main: "Come a little closer", sub: "The face is too small to tell reliably." };
    case "turned": return { kind: "move", main: "Face the camera", sub: "The head is turned too far." };
    default: break;
  }
  if (cap?.done) return { kind: "idle", main: "Check the result", sub: "Save or discard this registration." };
  const model = bannerModel();
  if (!peopleFor(model).length) return { kind: "idle", main: "No one is registered for this model", sub: "Use the Register tab to add a face." };
  if (!verdict) return { kind: "idle", main: "Looking", sub: "" };
  const top = verdict.top, next = verdict.next, need = settings.threshold[model];
  if (!verdict.steady) return { kind: "idle", main: "Checking…", sub: top ? `Best so far ${top.name}, score ${fmt(top.score)}` : "" };
  if (verdict.kind === "match") return { kind: "ok", main: top.name, sub: `Score ${fmt(top.score)}, ahead of ${next ? next.name : "everyone"} by ${fmt(verdict.gap)}. This would be marked.` };
  if (verdict.kind === "unsure") return { kind: "unsure", main: "Not sure", sub: `Looks like ${top.name} (${fmt(top.score)}) or ${next.name} (${fmt(next.score)}). Handed to the card.` };
  return { kind: "unknown", main: "Not recognised", sub: `Closest is ${top ? top.name : "no one"} at ${fmt(top?.score)}, below the ${fmt(need)} needed. Handed to the card.` };
}

function renderVerdict(check, verdict) {
  const t = verdictText(check, verdict);
  const box = $("verdict");
  box.dataset.kind = t.kind;
  $("vMain").textContent = t.main;
  $("vSub").textContent = t.sub;
}

function renderSpeed() {
  const keys = isBoth() ? Object.keys(RECOGNISERS).filter((k) => engine.recognisers[k]) : [settings.model];
  const per = keys.map((k) => `${RECOGNISERS[k]?.label.split(" (")[0]} ${Math.round(timings[k] || 0)} ms on the ${engine.providers[k] === "webgpu" ? "graphics chip" : "processor"}`);
  const size = seen ? `Face ${Math.round(seen.w)} px wide (${Math.round((seen.w / seen.pic) * 100)}% of the picture) · ` : "";
  $("speed").textContent = `${size}Finding the face ${Math.round(timing.find)} ms · making the template: ${per.join(" · ")} · ${timing.fps.toFixed(1)} pictures a second`;
}

// Side-by-side table, shown only when both models judge the same picture.
function renderCompare() {
  const box = $("compare");
  const per = isBoth() && !cap ? latest?.per : null;
  box.hidden = !per;
  if (!per) return;
  const truth = truthFromSelect();
  const body = $("compareBody");
  const sep = [];
  body.replaceChildren(...Object.keys(per).map((k) => {
    const { rows, verdict, ms } = per[k];
    const tr = document.createElement("tr");
    const result = !verdict.steady ? "Checking…" : verdict.kind === "match" ? verdict.top.name : verdict.kind === "unsure" ? "Not sure" : "Not recognised";
    const cells = [RECOGNISERS[k].label.split(" (")[0], result, fmt(verdict.top?.score), fmt(verdict.gap), `${Math.round(ms)} ms`];
    for (const c of cells) tr.insertCell().textContent = c;
    if (truth.kind === "person") {
      const right = rows.find((r) => r.id === truth.id)?.score;
      const other = rows.find((r) => r.id !== truth.id)?.score;
      if (right != null && other != null) sep.push(`${RECOGNISERS[k].label.split(" (")[0]} ${fmt(right - other)}`);
    }
    return tr;
  }));
  $("compareSep").textContent = sep.length ? `Room between the right person and the best other person: ${sep.join(" · ")}. More is safer.` : "Pick a registered person under Record how it did to see how much room each model leaves between the right person and everyone else.";
}

// Mirrored like the video: x runs right to left.
function drawMesh(ctx, W, H, colour, faceW) {
  const { pairs, points } = lines(settings.track === "mesh" ? "mesh" : "outline");
  const px = (i) => W - meshPts[i].x * W, py = (i) => meshPts[i].y * H;
  ctx.save();
  ctx.strokeStyle = colour;
  ctx.globalAlpha = settings.track === "mesh" ? 0.35 : 0.8;
  ctx.lineWidth = Math.max(1, W / 900);
  ctx.beginPath();
  for (const [a, b] of pairs) { ctx.moveTo(px(a), py(a)); ctx.lineTo(px(b), py(b)); }
  ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.fillStyle = colour;
  const r = Math.max(1.5, faceW * 0.004 * settings.dots);
  for (const i of points) { ctx.beginPath(); ctx.arc(px(i), py(i), r, 0, 6.3); ctx.fill(); }
  ctx.restore();
}

function draw(check, verdict) {
  const ctx = overlay.getContext("2d");
  const W = overlay.width, H = overlay.height;
  ctx.clearRect(0, 0, W, H);
  const f = check.main;
  if (!f) return;
  const scale = W / (seen?.pic || cam.videoWidth);
  const t = verdictText(check, verdict);
  const colour = VERDICT_COLOUR[t.kind] || VERDICT_COLOUR.idle;
  let x = W - (f.x + f.w) * scale, y = f.y * scale, w = f.w * scale, h = f.h * scale;
  if (meshPts) {
    // the mesh knows where the whole face is, forehead and chin included, so the box follows it
    let x0 = 1, x1 = 0, y0 = 1, y1 = 0;
    for (const p of meshPts) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); }
    const gx = (x1 - x0) * 0.06, gy = (y1 - y0) * 0.06;
    x = W - Math.min(1, x1 + gx) * W; w = (x1 - x0 + 2 * gx) * W;
    y = Math.max(0, y0 - gy) * H; h = (y1 - y0 + 2 * gy) * H;
  }
  ctx.lineWidth = Math.max(2, W / 400);
  ctx.strokeStyle = colour;
  ctx.strokeRect(x, y, w, h);
  ctx.fillStyle = colour;
  if (meshPts) drawMesh(ctx, W, H, colour, w);
  const r = Math.max(3, w * 0.012 * settings.dots * (meshPts ? 0.6 : 1));
  ctx.lineWidth = Math.max(1.5, r / 4);
  ctx.strokeStyle = "rgba(6, 18, 11, .85)";
  for (let i = 0; i < 5; i++) { ctx.beginPath(); ctx.arc(W - f.lm[i * 2] * scale, f.lm[i * 2 + 1] * scale, r, 0, 6.3); ctx.fill(); ctx.stroke(); }
  const label = cap ? (check.state === "ok" ? "" : t.main) : (t.kind === "ok" && verdict?.top ? verdict.top.name : t.main);
  if (label) {
    const size = Math.max(16, W / 26);
    ctx.font = `600 ${size}px system-ui, sans-serif`;
    const pad = size * 0.4, tw = ctx.measureText(label).width;
    const ly = Math.max(0, y - size - pad * 2);
    const lx = Math.max(0, Math.min(x, W - tw - pad * 2));
    ctx.fillStyle = colour;
    ctx.fillRect(lx, ly, tw + pad * 2, size + pad * 2);
    ctx.fillStyle = "#06120b";
    ctx.textBaseline = "top";
    ctx.fillText(label, lx + pad, ly + pad);
  }
}

// ------------------------------------------------------------------ settings panel
function syncSliders() {
  const m = isBoth() ? bannerModel() : settings.model;
  $("threshold").value = settings.threshold[m];
  $("thresholdOut").textContent = fmt(settings.threshold[m]);
  $("margin").value = settings.margin;
  $("marginOut").textContent = fmt(settings.margin);
  $("provider").value = settings.provider;
  $("dots").value = settings.dots;
  $("track").value = settings.track;
  $("trackHint").textContent = settings.track === "basic" ? "" : meshState === "loading" ? "Loading the face mesh…" : meshState === "missing" ? "The face mesh could not load, so only the 5 basic points show. Run npm run models and npm install." : "";
  $("minface").value = settings.minFace;
  $("minfaceOut").textContent = `${Math.round(settings.minFace * 100)}% of the picture`;
  $("samples").value = String(settings.samples);
  $("thresholdField").hidden = isBoth();
  $("bothHint").hidden = !isBoth();
  $("bothHint").textContent = `Each model uses its own score: SFace ${fmt(settings.threshold.sface)}, AuraFace ${fmt(settings.threshold.aura)}. Pick one model above to change it.`;
}
const saveSettings = () => writeJson("faceLab.settings", settings);

$("model").addEventListener("change", (e) => { settings.model = e.target.value; settings.chose = true; resetStab(); latest = null; syncSliders(); saveSettings(); renderPeople(); });
$("provider").addEventListener("change", async (e) => { settings.provider = e.target.value; saveSettings(); await reloadRecognisers(); });
$("threshold").addEventListener("input", (e) => { settings.threshold[settings.model] = Number(e.target.value); $("thresholdOut").textContent = fmt(Number(e.target.value)); resetStab(); saveSettings(); });
$("track").addEventListener("change", (e) => { settings.track = e.target.value; saveSettings(); syncSliders(); });
$("minface").addEventListener("input", (e) => { settings.minFace = Number(e.target.value); $("minfaceOut").textContent = `${Math.round(settings.minFace * 100)}% of the picture`; saveSettings(); });
$("dots").addEventListener("input", (e) => { settings.dots = Number(e.target.value); saveSettings(); });
$("samples").addEventListener("change", (e) => { settings.samples = Number(e.target.value); saveSettings(); });
$("margin").addEventListener("input", (e) => { settings.margin = Number(e.target.value); $("marginOut").textContent = fmt(Number(e.target.value)); resetStab(); saveSettings(); });

// tabs
const TABS = ["test", "register", "results"];
function showTab(name) {
  for (const t of TABS) {
    $(`t-${t}`).setAttribute("aria-selected", String(t === name));
    $(`p-${t}`).hidden = t !== name;
  }
  if (name === "results") renderResults();
}
for (const t of TABS) $(`t-${t}`).addEventListener("click", () => showTab(t));
$("camStart").addEventListener("click", startCamera);

// ------------------------------------------------------------------ people and registering
function renderPeople() {
  const ul = $("people");
  $("peopleCount").textContent = people.length ? `(${people.length})` : "";
  $("peopleEmpty").hidden = people.length > 0;
  ul.replaceChildren(...people.map((p) => {
    const li = document.createElement("li");
    const who = document.createElement("div");
    who.className = "who";
    const b = document.createElement("b");
    b.textContent = p.name;
    const small = document.createElement("small");
    const models = Object.keys(RECOGNISERS).filter((k) => p.templates?.[k]?.length);
    small.textContent = `${p.templates[models[0]]?.length || 0} samples · ${models.map((k) => RECOGNISERS[k].label.split(" (")[0]).join(", ")}`;
    who.append(b, small);
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn";
    btn.textContent = "Remove";
    let armed = null;
    btn.addEventListener("click", async () => {
      if (!armed) {
        btn.textContent = "Really remove?";
        armed = setTimeout(() => { armed = null; btn.textContent = "Remove"; }, 3000);
        return;
      }
      clearTimeout(armed);
      await removePerson(p.id);
      people = people.filter((x) => x.id !== p.id);
      resetStab();
      renderPeople();
    });
    li.append(who, btn);
    return li;
  }));
  const sel = $("truth");
  const keep = sel.value;
  sel.replaceChildren(
    new Option("Someone who is not registered", "stranger"),
    new Option("A photo or a screen", "photo"),
    ...peopleInView().map((p) => new Option(`${p.name} (registered)`, `person:${p.id}`)),
  );
  if ([...sel.options].some((o) => o.value === keep)) sel.value = keep;
}

function renderCapture() {
  const dots = $("capDots");
  if (!cap) { dots.replaceChildren(); $("capPrompt").textContent = ""; return; }
  dots.replaceChildren(...Array.from({ length: cap.total }, (_, i) => {
    const li = document.createElement("li");
    li.dataset.done = String(i < cap.n);
    return li;
  }));
  $("capPrompt").textContent = cap.done ? `All ${cap.total} pictures taken.` : PROMPTS[cap.n % PROMPTS.length];
}

$("capStart").addEventListener("click", () => {
  const name = $("name").value.trim();
  const problem = !camOn ? "Start the camera first."
    : busy || !engine.recognisers.sface ? "The models are still loading."
    : status.aura?.state === "loading" ? "AuraFace is still loading. Wait for it so the person is saved for both models."
    : !name ? "Type a name first."
    : people.some((p) => p.name.toLowerCase() === name.toLowerCase()) ? "That name is already registered."
    : !$("consent").checked ? "Tick the box to confirm this person agreed."
    : null;
  if (problem) { $("capPrompt").textContent = problem; return; }
  const samples = {};
  for (const k of Object.keys(engine.recognisers)) samples[k] = [];
  cap = { name, samples, n: 0, total: settings.samples, last: 0, done: false };
  $("capStart").hidden = true;
  $("capCancel").hidden = false;
  $("capConfirm").hidden = true;
  renderCapture();
});

function endCapture() {
  cap = null;
  $("capStart").hidden = false;
  $("capCancel").hidden = true;
  $("capConfirm").hidden = true;
  renderCapture();
}
$("capCancel").addEventListener("click", endCapture);
$("capDiscard").addEventListener("click", endCapture);

function finishCapture() {
  cap.done = true;
  $("capCancel").hidden = true;
  const warnings = [];
  for (const key of Object.keys(cap.samples)) {
    const limit = settings.threshold[key] - 0.05;
    for (const p of people) {
      const list = p.templates?.[key];
      if (!list) continue;
      let best = -1;
      for (const a of cap.samples[key]) for (const b of list) best = Math.max(best, cosine(a, b));
      if (best >= limit) warnings.push(`${p.name} (${fmt(best)} on ${RECOGNISERS[key].label.split(" (")[0]})`);
    }
  }
  const box = $("capConfirm");
  box.hidden = false;
  box.dataset.clean = String(!warnings.length);
  $("capWarn").textContent = warnings.length
    ? `This face looks a lot like ${warnings.join(", ")}. Saving it makes these two easy to mix up.`
    : "No look-alikes among the people already registered.";
  $("capSave").textContent = warnings.length ? "Save anyway" : "Save";
  renderCapture();
}

$("capSave").addEventListener("click", async () => {
  const person = { id: crypto.randomUUID(), name: cap.name, createdAt: Date.now(), consentAt: Date.now(), templates: cap.samples };
  await savePerson(person);
  people.push(person);
  $("name").value = "";
  $("consent").checked = false;
  endCapture();
  renderPeople();
});

// ------------------------------------------------------------------ logging attempts
function truthFromSelect() {
  const v = $("truth").value;
  if (v === "stranger") return { kind: "stranger" };
  if (v === "photo") return { kind: "photo" };
  const id = v.replace("person:", "");
  return { kind: "person", id, name: people.find((p) => p.id === id)?.name || "?" };
}

function logAttempt() {
  if (!latest || !latest.ready) return false;
  const truth = truthFromSelect();
  const both = Object.keys(latest.per).length > 1;
  for (const [model, { rows, verdict, ms }] of Object.entries(latest.per)) {
    const others = rows.filter((r) => r.id !== truth.id);
    logs.push({
      at: Date.now(),
      fw: latest.fw,
      share: latest.fw / latest.pw,
      model,
      both,
      ms,
      threshold: settings.threshold[model],
      margin: settings.margin,
      truth,
      verdict: { kind: verdict.kind, id: verdict.top?.id ?? null, name: verdict.top?.name ?? null, score: verdict.top?.score ?? null, gap: verdict.gap },
      genuineScore: truth.kind === "person" ? rows.find((r) => r.id === truth.id)?.score ?? null : null,
      impostorScore: truth.kind === "person" ? others[0]?.score ?? null : truth.kind === "stranger" ? rows[0]?.score ?? null : null,
      outcome: classify(truth, verdict),
    });
  }
  writeJson("faceLab.logs", logs.slice(-3000));
  return true;
}

$("logOne").addEventListener("click", () => {
  const ok = logAttempt();
  const last = logs.slice(-(latest ? Object.keys(latest.per).length : 1));
  const said = last.map((r) => `${RECOGNISERS[r.model].label.split(" (")[0]}: ${OUTCOME_TEXT[r.outcome]}`).join(" · ");
  $("logHint").textContent = ok ? `Logged. ${said}.` : "Nothing to log yet. Wait until a face is in view and the result has settled.";
  if (!$("p-results").hidden) renderResults();
});

$("logBurst").addEventListener("click", () => {
  if (burst) { stopBurst(); return; }
  burst = { done: 0, started: Date.now() };
  $("logBurst").textContent = "Stop (0 of 20)";
  burst.timer = setInterval(() => {
    if (logAttempt()) burst.done += 1;
    $("logBurst").textContent = `Stop (${burst.done} of 20)`;
    if (burst.done >= 20 || Date.now() - burst.started > 60000) stopBurst();
  }, 500);
});

function stopBurst() {
  clearInterval(burst.timer);
  $("logHint").textContent = `Logged ${burst.done} attempts.`;
  burst = null;
  $("logBurst").textContent = "Log 20 attempts";
}

// ------------------------------------------------------------------ results
const shortName = (k) => RECOGNISERS[k].label.split(" (")[0];
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

function addTable(host, title, head, rows, note) {
  const block = document.createElement("div");
  block.className = "res-block";
  const h = document.createElement("h2");
  h.textContent = title;
  const table = document.createElement("table");
  table.className = "tally h2h";
  const hr = table.createTHead().insertRow();
  for (const t of head) { const th = document.createElement("th"); th.textContent = t; hr.append(th); }
  const body = table.createTBody();
  for (const r of rows) {
    const tr = body.insertRow();
    tr.dataset.bad = String(!!r.bad);
    for (const c of r.cells) tr.insertCell().textContent = c;
  }
  block.append(h, table);
  if (note) { const p = document.createElement("p"); p.className = "hint"; p.textContent = note; block.append(p); }
  host.append(block);
}

// Both models judged the very same pictures, so these numbers are a fair race.
function headToHead(host) {
  const both = logs.filter((r) => r.both);
  const keys = Object.keys(RECOGNISERS).filter((k) => both.some((r) => r.model === k));
  if (keys.length < 2) return;
  const sums = Object.fromEntries(keys.map((k) => [k, summarise(both, k)]));
  const lines = [
    ["Pictures judged", (k) => sums[k].attempts],
    ["Marked the wrong person", (k) => sums[k].counts.wrong_person, true],
    ["Handed to the card", (k) => sums[k].counts.handed_to_card],
    ["Photo or screen accepted", (k) => sums[k].counts.photo_accepted, true],
    ["Lowest score, right person", (k) => fmt(sums[k].lowestRight)],
    ["Highest score, anyone else", (k) => fmt(sums[k].highestWrong)],
    ["Room between them", (k) => (sums[k].lowestRight != null && sums[k].highestWrong != null ? fmt(sums[k].lowestRight - sums[k].highestWrong) : "–")],
    ["Time per face", (k) => `${Math.round(mean(both.filter((r) => r.model === k).map((r) => r.ms)) || 0)} ms`],
  ];
  const rows = lines.map(([name, get, bad]) => ({ cells: [name, ...keys.map(get)], bad: bad && keys.some((k) => get(k) > 0) }));
  const room = keys.map((k) => (sums[k].lowestRight != null && sums[k].highestWrong != null ? sums[k].lowestRight - sums[k].highestWrong : null));
  let note = "Log some attempts with a registered person and with someone not registered to see which model leaves more room.";
  if (room.every((x) => x != null)) {
    const best = room[0] === room[1] ? null : keys[room[0] > room[1] ? 0 : 1];
    note = best ? `${shortName(best)} leaves more room between the right person and everyone else. More room means fewer mistakes.` : "Both leave the same room.";
  }
  addTable(host, "Light against heavy, same pictures", ["", ...keys.map(shortName)], rows, note);
}

// Marked-right rate by how big the face was in the picture (a stand-in for distance).
const BANDS = [["Close: face over 22% of the picture", (x) => x >= 0.22], ["Middle: 14 to 22%", (x) => x >= 0.14 && x < 0.22], ["Far: under 14%", (x) => x < 0.14]];
function byDistance(host) {
  const mine = logs.filter((r) => r.share != null && r.truth.kind === "person");
  if (!mine.length) return;
  const keys = Object.keys(RECOGNISERS).filter((k) => mine.some((r) => r.model === k));
  const rows = BANDS.map(([name, inBand]) => {
    const cells = keys.map((k) => {
      const rs = mine.filter((r) => r.model === k && inBand(r.share));
      if (!rs.length) return "–";
      const ok = rs.filter((r) => r.outcome === "correct").length;
      const low = Math.min(...rs.map((r) => r.genuineScore ?? 1));
      return `${ok} of ${rs.length} · low ${fmt(low)}`;
    });
    return { cells: [name, ...cells] };
  });
  addTable(host, "Right person marked, by distance", ["Face size", ...keys.map(shortName)], rows,
    "Each cell shows how many were marked correctly, and the lowest score the right person got. Move back a step at a time and log 20 at each spot.");
}

function renderResults() {
  const host = $("results");
  host.replaceChildren();
  if (!logs.length) {
    const p = document.createElement("p");
    p.className = "empty";
    p.textContent = "No attempts logged yet. On the Test tab, say who is in front of the camera and press Log this attempt.";
    host.append(p);
    return;
  }
  headToHead(host);
  byDistance(host);
  for (const key of Object.keys(RECOGNISERS)) {
    const s = summarise(logs, key);
    if (!s.attempts) continue;
    const block = document.createElement("div");
    block.className = "res-block";
    const h = document.createElement("h2");
    h.textContent = `${RECOGNISERS[key].label} · ${s.attempts} attempts`;
    const table = document.createElement("table");
    table.className = "tally";
    for (const [k, text] of Object.entries(OUTCOME_TEXT)) {
      if (!s.counts[k] && k !== "wrong_person") continue;
      const tr = table.insertRow();
      tr.dataset.bad = String(BAD_OUTCOMES.has(k) && s.counts[k] > 0);
      tr.insertCell().textContent = text;
      tr.insertCell().textContent = s.counts[k];
    }
    const read = document.createElement("div");
    read.className = "read";
    const a = document.createElement("p");
    a.textContent = `Lowest score for the right person: ${fmt(s.lowestRight)}. Highest score for anyone else: ${fmt(s.highestWrong)}.`;
    const b = document.createElement("p");
    if (s.lowestRight != null && s.highestWrong != null) {
      b.textContent = s.lowestRight > s.highestWrong
        ? `Any match score from ${fmt(s.highestWrong + 0.01)} to ${fmt(s.lowestRight)} would have made no mistakes here. The wider that gap, the safer.`
        : `The scores overlap by ${fmt(s.highestWrong - s.lowestRight)}. At this camera quality the model cannot always tell these faces apart.`;
    } else b.textContent = "Log attempts with a registered person and with someone not registered to see where the score should sit.";
    read.append(a, b);
    block.append(h, table, read);
    host.append(block);
  }
  const bar = document.createElement("p");
  bar.className = "hint";
  bar.textContent = `The real pilot needs zero wrong-person marks in at least 3000 attempts, no more than 5 in 100 handed to the card, and every photo or screen refused. This page has ${logs.length} attempts.`;
  const recent = document.createElement("ul");
  recent.className = "recent";
  for (const r of logs.slice(-12).reverse()) {
    const li = document.createElement("li");
    li.dataset.bad = String(BAD_OUTCOMES.has(r.outcome));
    const who = r.truth.kind === "person" ? r.truth.name : r.truth.kind === "stranger" ? "a stranger" : "a photo or screen";
    li.textContent = `${new Date(r.at).toLocaleTimeString()} · ${RECOGNISERS[r.model].label.split(" (")[0]} · ${who}: ${OUTCOME_TEXT[r.outcome]}${r.verdict.name && r.verdict.kind === "match" ? ` as ${r.verdict.name}` : ""} (${fmt(r.verdict.score)})`;
    recent.append(li);
  }
  host.append(bar, recent);
}

$("clearBtn").addEventListener("click", (e) => {
  const btn = e.currentTarget;
  if (btn.dataset.armed !== "1") {
    btn.dataset.armed = "1";
    btn.textContent = "Really clear?";
    setTimeout(() => { btn.dataset.armed = ""; btn.textContent = "Clear results"; }, 3000);
    return;
  }
  logs = [];
  writeJson("faceLab.logs", logs);
  btn.dataset.armed = "";
  btn.textContent = "Clear results";
  renderResults();
});

$("exportBtn").addEventListener("click", () => {
  const body = JSON.stringify({ exportedAt: new Date().toISOString(), settings, attempts: logs }, null, 2);
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([body], { type: "application/json" }));
  a.download = `face-lab-results-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
});

// ------------------------------------------------------------------ start
(async function start() {
  people = await loadPeople();
  syncSliders();
  setStatus("yunet", { state: "waiting" });
  renderPeople();
  renderVerdict();
  loadEverything().then(() => renderPeople());
  tick();
})();
