import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { photoBatches, PHOTOS_PER_CALL } from "./rowPhotos";
import { RowFace } from "./TeacherAttendance";

describe("asking for register photos", () => {
  it("asks 20 at a time, each student once, never an empty id", () => {
    const ids = Array.from({ length: 45 }, (_, i) => `s${i}`);
    const batches = photoBatches([...ids, "s3", ""]);
    expect(PHOTOS_PER_CALL).toBe(20);
    expect(batches.map((b) => b.length)).toEqual([20, 20, 5]);
    expect(batches.flat()).toEqual(ids);
    expect(photoBatches([])).toEqual([]);
  });
});

describe("the picture at the start of a row", () => {
  it("shows the small photo, sized so the row does not jump", () => {
    const html = renderToStaticMarkup(<RowFace name="Asha Kumari" url="blob:x" />);
    expect(html).toContain('src="blob:x"');
    expect(html).toContain('width="40"');
    expect(html).toContain('loading="lazy"');
    expect(html).toContain('aria-hidden="true"');
  });

  it("shows initials when the office has no photo", () => {
    const html = renderToStaticMarkup(<RowFace name="Asha Kumari" url={null} />);
    expect(html).not.toContain("<img");
    expect(html).toContain(">AK<");
  });
});
