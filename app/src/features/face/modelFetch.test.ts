import { describe, expect, it } from "vitest";
import { MODEL_CACHE, OLD_MODEL_CACHES, checkModelResponse } from "./modelFetch";

const res = (body: string, type: string, status = 200) =>
  new Response(body, { status, headers: { "content-type": type } });

describe("a face model download", () => {
  it("accepts the model file itself", () => {
    expect(() => checkModelResponse(res("onnx-bytes", "application/octet-stream"))).not.toThrow();
  });

  it("refuses the app's own page sent back in place of a missing model, and says how to put the models in", () => {
    // A server without the model files answers with index.html and status 200; caching that broke face sign-in.
    expect(() => checkModelResponse(res("<!doctype html>", "text/html; charset=utf-8"))).toThrow(/npm run models/);
  });

  it("refuses a failed download", () => {
    expect(() => checkModelResponse(res("", "application/octet-stream", 404))).toThrow(/missing on this server/);
  });

  it("keeps models in a new browser store and clears the old one that could hold a web page", () => {
    expect(MODEL_CACHE).toBe("face-models-v2");
    expect(OLD_MODEL_CACHES).toContain("face-models-v1");
    expect(OLD_MODEL_CACHES).not.toContain(MODEL_CACHE);
  });
});
