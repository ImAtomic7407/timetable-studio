/**
 * Rules for downloading the face models into the browser.
 *
 * A server without the model files answers a missing file with the app's own
 * page (status 200). Saved as a model, that page broke face sign-in with
 * "protobuf parsing failed" until the browser's store was cleared by hand.
 */

/** v2: the v1 store could hold the app's page in place of a missing model. */
export const MODEL_CACHE = "face-models-v2";
/** Older stores, cleared on first use. */
export const OLD_MODEL_CACHES = ["face-models-v1"] as const;

/** Throws a plain message unless this is a real model file. */
export function checkModelResponse(res: Response): asserts res is Response & { body: ReadableStream<Uint8Array> } {
  const webPage = (res.headers.get("content-type") ?? "").includes("text/html");
  if (!res.ok || !res.body || webPage) {
    throw new Error("The face models are missing on this server. Ask the person who set this up to run `cd app && npm run models`.");
  }
}
