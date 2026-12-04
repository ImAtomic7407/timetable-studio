// Optional face mesh (Google MediaPipe Face Landmarker, Apache-2.0): 478 points on the face.
// It is only drawn on screen to show the face is being followed. It plays no part in who is recognised.
// Loaded on demand; if the files are missing the page carries on with the 5 basic points.

let landmarker = null;
let api = null;
let loading = null;
let lastStamp = 0;

export function meshReady() { return !!landmarker; }

export function loadMesh() {
  loading ||= (async () => {
    api = await import("/vendor/mediapipe/vision_bundle.mjs");
    const files = await api.FilesetResolver.forVisionTasks("/vendor/mediapipe/wasm");
    landmarker = await api.FaceLandmarker.createFromOptions(files, {
      baseOptions: { modelAssetPath: "/models/face_landmarker.task", delegate: "CPU" },
      runningMode: "VIDEO",
      numFaces: 1,
    });
  })().catch((e) => { loading = null; throw e; });
  return loading;
}

/** The 478 points of the face in the current video picture, each {x, y} from 0 to 1, or null. */
export function meshOf(video) {
  if (!landmarker) return null;
  const stamp = Math.max(performance.now(), lastStamp + 1); // the model wants time to move forward
  lastStamp = stamp;
  return landmarker.detectForVideo(video, stamp).faceLandmarks?.[0] || null;
}

/** Pairs of point numbers to join with a line, and the points they use. */
export function lines(kind) {
  const set = kind === "mesh" ? api.FaceLandmarker.FACE_LANDMARKS_TESSELATION : api.FaceLandmarker.FACE_LANDMARKS_CONTOURS;
  const pairs = set.map((c) => [c.start, c.end]);
  return { pairs, points: [...new Set(pairs.flat())] };
}
