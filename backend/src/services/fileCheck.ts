import { FILE_KINDS, cleanFileName } from "@core";
import { ValidationError } from "./errors.js";

/**
 * A second wall behind the name check: the first bytes must match the kind the
 * name claims, so a program renamed "notes.pdf" is refused. Files are also
 * served with `sandbox` + `nosniff`, so this is not the only wall.
 * Text kinds accept any encoding (a Windows-made CSV still goes); they only must
 * not hold a NUL byte in the first 64 KB.
 */

const TEXT_SCAN = 64 * 1024;
const PDF_SCAN = 1024;

const at = (data: Buffer, offset: number, bytes: number[] | string) => {
  const want = typeof bytes === "string" ? Buffer.from(bytes, "latin1") : Buffer.from(bytes);
  return data.length >= offset + want.length && data.subarray(offset, offset + want.length).equals(want);
};

const ZIP = [0x50, 0x4b, 0x03, 0x04];
const EMPTY_ZIP = [0x50, 0x4b, 0x05, 0x06];
const OLE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

export const isJpeg = (data: Buffer) => at(data, 0, [0xff, 0xd8, 0xff]);
const isPng = (data: Buffer) => at(data, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const isWebp = (data: Buffer) => at(data, 0, "RIFF") && at(data, 8, "WEBP");
const isPdf = (data: Buffer) => data.subarray(0, PDF_SCAN).includes(Buffer.from("%PDF-", "latin1"));
const isZip = (data: Buffer) => at(data, 0, ZIP);
const isOle = (data: Buffer) => at(data, 0, OLE);
const isText = (data: Buffer) => !data.subarray(0, TEXT_SCAN).includes(0);

const RULES: Record<string, (data: Buffer) => boolean> = {
  pdf: isPdf,
  png: isPng,
  jpg: isJpeg,
  jpeg: isJpeg,
  webp: isWebp,
  docx: isZip,
  xlsx: isZip,
  pptx: isZip,
  zip: (d) => isZip(d) || at(d, 0, EMPTY_ZIP),
  doc: isOle,
  xls: isOle,
  ppt: isOle,
  txt: isText,
  md: isText,
  csv: isText,
};

const article = (label: string) => (/^[aeiou]/i.test(label) ? "an" : "a");

/** Throws a ValidationError with the words to show when the name or the bytes are wrong. */
export function checkContent(name: string, data: Buffer): void {
  let clean: string;
  try {
    clean = cleanFileName(name);
  } catch (e) {
    throw new ValidationError((e as Error).message);
  }
  const ext = clean.slice(clean.lastIndexOf(".") + 1).toLowerCase();
  const rule = RULES[ext];
  const label = FILE_KINDS[ext].label;
  if (!rule || !rule(data)) throw new ValidationError(`This file is not really ${article(label)} ${label}`);
}
