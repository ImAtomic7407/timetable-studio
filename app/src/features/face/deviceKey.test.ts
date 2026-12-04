/// <reference types="node" />
import { createHash, createPublicKey, verify } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildRequest, encodeTemplate, fromBase64, newKeyPair, signedMessage, type StoredDevice } from "./deviceKey";

/** What the server computes (backend/src/services/faceLogin.ts `signedMessage`), repeated here on purpose. */
function serverMessage(nonce: string, deviceId: string, templates: string[]): Buffer {
  const h = createHash("sha256");
  for (const t of templates) h.update(t).update("\n");
  return Buffer.from(`${nonce}|${deviceId}|${h.digest("hex")}`, "utf8");
}

const unit = (seed: number) => {
  const v = new Float32Array(512).map((_, i) => Math.sin(seed * 13.7 + i));
  const n = Math.hypot(...v);
  return v.map((x) => x / n);
};

describe("face sign-in device key", () => {
  it("signs the exact bytes the server rebuilds, and the server's check accepts it", async () => {
    const { privateKey, publicKey } = await newKeyPair();
    const dev: StoredDevice = { deviceId: "dev-1", label: "Test", privateKey, publicKey, createdAt: 1 };
    const probes = [unit(1), unit(2), unit(3)];
    const req = await buildRequest([dev], "nonce-abcdef", "auraface-v1", probes);

    expect(req.templates).toHaveLength(3);
    expect(req.attempts).toHaveLength(1);
    const message = serverMessage("nonce-abcdef", "dev-1", req.templates);
    expect(Buffer.from(await signedMessage("nonce-abcdef", "dev-1", req.templates))).toEqual(message);

    const key = createPublicKey({ key: Buffer.from(publicKey, "base64"), format: "der", type: "spki" });
    const ok = verify("sha256", message, { key, dsaEncoding: "ieee-p1363" }, Buffer.from(req.attempts[0].signature, "base64"));
    expect(ok).toBe(true);
    // A different set of faces does not verify under the same signature.
    const other = serverMessage("nonce-abcdef", "dev-1", [req.templates[0], req.templates[1], encodeTemplate(unit(9))]);
    expect(verify("sha256", other, { key, dsaEncoding: "ieee-p1363" }, Buffer.from(req.attempts[0].signature, "base64"))).toBe(false);
  });

  it("keeps the private key unreadable", async () => {
    const { privateKey } = await newKeyPair();
    expect(privateKey.extractable).toBe(false);
    await expect(crypto.subtle.exportKey("pkcs8", privateKey)).rejects.toThrow();
  });

  it("writes templates as little-endian 32-bit floats", () => {
    const t = new Float32Array([1, -2.5, 0.125]);
    const bytes = fromBase64(encodeTemplate(t));
    expect(bytes.length).toBe(12);
    const view = new DataView(bytes.buffer);
    expect([0, 1, 2].map((i) => view.getFloat32(i * 4, true))).toEqual([1, -2.5, 0.125]);
  });

  it("signs once per key held here, newest first, at most eight", async () => {
    const devices: StoredDevice[] = [];
    for (let i = 0; i < 10; i++) {
      const k = await newKeyPair();
      devices.push({ deviceId: `d${i}`, label: "x", privateKey: k.privateKey, publicKey: k.publicKey, createdAt: i });
    }
    const req = await buildRequest(devices, "nonce-abcdef", "auraface-v1", [unit(1), unit(2), unit(3)]);
    expect(req.attempts.map((a) => a.deviceId)).toEqual(["d9", "d8", "d7", "d6", "d5", "d4", "d3", "d2"]);
  });
});
