/**
 * The one place that turns a picture into the text of a QR code.
 *
 * This is ZXing-C++ compiled to WebAssembly — the same decoder behind most
 * industrial scanners. It replaced jsQR because jsQR gives up on a code held at
 * an angle: measured against synthetic camera frames of a credential card, jsQR
 * failed from about 45° off the camera axis while this reads past 55°, and does
 * it in roughly half the time even with every "try harder" option turned on.
 *
 * Nothing here knows about cameras or React — it takes pixels and returns a
 * string, so it can be tested, swapped or reused on its own.
 */
import wasmUrl from "zxing-wasm/reader/zxing_reader.wasm?url";
import { prepareZXingModule, readBarcodesFromImageData, type ReaderOptions } from "zxing-wasm/reader";

// Serve the WebAssembly from our own bundle. Left alone the library fetches it
// from a public CDN, which would make signing in depend on the internet — and
// this system is meant to work in a room with no network at all.
prepareZXingModule({
  overrides: {
    locateFile: (path: string, prefix: string) => (path.endsWith(".wasm") ? wasmUrl : prefix + path),
  },
  fireImmediately: true,
});

const OPTIONS: ReaderOptions = {
  formats: ["QRCode"],
  /** Spend the extra passes: a person holding a card is slower than the CPU. */
  tryHarder: true,
  /** A card held sideways or upside down is still the same card. */
  tryRotate: true,
  /** Reads a light-on-dark code, which is what a phone in dark mode shows. */
  tryInvert: true,
  /** Helps when the code fills much of the frame. */
  tryDownscale: true,
  maxNumberOfSymbols: 1,
};

/** The code's text, or null if this picture doesn't hold a readable one. */
export async function decodeQr(image: ImageData): Promise<string | null> {
  try {
    const [found] = await readBarcodesFromImageData(image, OPTIONS);
    return found?.text || null;
  } catch {
    // A decoder failure is just a frame without a code; the next one follows.
    return null;
  }
}

/**
 * Load and compile the WebAssembly before anyone points a card at the camera,
 * so the first frame is decoded as fast as the hundredth. Safe to call twice.
 */
export function warmUpDecoder(): void {
  const blank = new ImageData(new Uint8ClampedArray(4 * 16 * 16), 16, 16);
  void decodeQr(blank);
}
