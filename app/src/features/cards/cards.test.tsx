import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import qrcode from "qrcode-generator";
import type { Student, StudentPass, StudentQuery } from "../../data/api/students";
import type { User } from "../../domain/types";
import { rootFolder, safeName, savedLine, studentCard, teacherCard, uniqueNames, type CardFile } from "./cardFiles";
import { cellSize, fitName, qrMatrix, wrapLines } from "./drawCard";
import { BATCH, gatherStudents, gatherTeachers, teacherAccounts } from "./gather";
import { folderSink, saveAll, zipSink, type FolderHandle } from "./saveCards";
import { crc32, makeZip } from "./zip";
import { Choices, Intro, Outcome } from "./SaveCardsModal";

const student = (n: number, over: Partial<Student> = {}): Student => ({
  id: `s${n}`, rollNo: `26BCA${String(n).padStart(3, "0")}`, admissionYear: 2026, serial: n, name: `Student ${n}`,
  status: "active", statusOn: null, statusReason: null, sectionId: "secA", streamCode: "BCA", stream: "BCA",
  year: 2, section: "A", classId: null, className: null, retired: false, account: null, details: null, fields: {}, memberships: [],
  ...over,
} as Student);

const user = (over: Partial<User>): User => ({
  id: "u1", username: "u1", name: "Anita Rao", email: "", role: "teacher", passwordHash: "", mustChangePassword: false,
  teacherId: "t1", teacherCode: "T012", lastLoginAt: null, active: true, theme: "light", ...over,
} as User);

const CODE = "ABCDEFGHJKLMNPQRSTUVWXYZ234";

describe("file and folder names", () => {
  it("never holds a mark a computer refuses in a file name", () => {
    expect(safeName("a/b\\c:d*e?f\"g<h>i|j")).toBe("a b c d e f g h i j");
    expect(safeName("  ..Riya.  ")).toBe("Riya");
    expect(safeName("")).toBe("Unnamed");
    expect(safeName("///", "26BCA001")).toBe("26BCA001");
    expect(safeName("CON")).toBe("CON_");
    expect(safeName("x".repeat(200))).toHaveLength(80);
    expect(safeName("रिया शर्मा")).toBe("रिया शर्मा");
  });

  it("puts a student in their class folder under Students, named by roll no. and name", () => {
    const f = studentCard(student(235, { name: "Riya Sharma" }), CODE);
    expect(f.folder).toEqual(["Students", "BCA 2 A"]);
    expect(f.file).toBe("26BCA235 Riya Sharma.png");
    expect(f.face).toMatchObject({ payload: CODE, name: "Riya Sharma", line: "26BCA235 · BCA 2A" });
    expect(f.face.code).toBe("ABCDEFGHJ KLMNPQRST UVWXYZ234");
  });

  it("puts a teacher under Teachers with their teacher code, and the typed code under a label", () => {
    const f = teacherCard(user({ roleName: "Teacher" }), { payload: "CTS1:x.y", cardCode: "AB12-CD34" });
    expect(f.folder).toEqual(["Teachers"]);
    expect(f.file).toBe("Anita Rao (T012).png");
    expect(f.face).toMatchObject({ payload: "CTS1:x.y", name: "Anita Rao", code: "AB12-CD34", codeLabel: "No camera? Type this code" });
  });

  it("never writes one person's card over another's with the same name", () => {
    const a: CardFile = { folder: ["Teachers"], file: "Anita Rao.png", face: { payload: "1", name: "", line: "", code: null } };
    const out = uniqueNames([a, { ...a }, { ...a, folder: ["Other"] }, { ...a, file: "anita rao.png" }]);
    expect(out.map((f) => f.file)).toEqual(["Anita Rao.png", "Anita Rao (2).png", "Anita Rao.png", "anita rao (3).png"]);
  });

  it("dates the folder so a second save does not mix with the first", () => {
    expect(rootFolder(new Date(2026, 9, 10))).toBe("QR cards 2026-10-10");
    expect(savedLine(1, 0)).toBe("1 card saved.");
    expect(savedLine(30, 2)).toMatch(/30 cards saved\. 2 could not be saved/);
  });
});

describe("the .zip", () => {
  it("carries the standard check numbers", () => {
    const enc = new TextEncoder();
    expect(crc32(enc.encode("123456789"))).toBe(0xcbf43926);
    expect(crc32(enc.encode(""))).toBe(0);
  });

  it("holds each file whole, under its folders, readable back", () => {
    const enc = new TextEncoder();
    const files = [
      { path: "QR cards/Students/BCA 2 A/26BCA235 Riya.png", data: enc.encode("first") },
      { path: "QR cards/Teachers/Anita Rao.png", data: enc.encode("second file") },
    ];
    const zip = makeZip(files, new Date(2026, 9, 10, 12, 30));
    const v = new DataView(zip.buffer);
    expect(v.getUint32(0, true)).toBe(0x04034b50);
    const end = zip.length - 22;
    expect(v.getUint32(end, true)).toBe(0x06054b50);
    expect(v.getUint16(end + 10, true)).toBe(2);

    // Walk the list at the back to each file, as an unzip tool does.
    let at = v.getUint32(end + 16, true);
    for (const f of files) {
      expect(v.getUint32(at, true)).toBe(0x02014b50);
      const nameLen = v.getUint16(at + 28, true);
      const name = new TextDecoder().decode(zip.subarray(at + 46, at + 46 + nameLen));
      expect(name).toBe(f.path);
      const local = v.getUint32(at + 42, true);
      const size = v.getUint32(local + 18, true);
      const data = zip.subarray(local + 30 + v.getUint16(local + 26, true), local + 30 + v.getUint16(local + 26, true) + size);
      expect(new TextDecoder().decode(data)).toBe(new TextDecoder().decode(f.data));
      expect(v.getUint32(local + 14, true)).toBe(crc32(f.data));
      at += 46 + nameLen;
    }
  });
});

describe("drawing a card", () => {
  it("draws the same QR as the screen, with the four-square quiet border", () => {
    const grid = qrMatrix(CODE);
    const qr = qrcode(0, "M"); qr.addData(CODE); qr.make();
    const n = qr.getModuleCount();
    expect(grid).toHaveLength(n + 8);
    expect(grid[0].every((d) => !d)).toBe(true);
    expect(grid[4][4]).toBe(true); // the top-left finder square
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) expect(grid[r + 4][c + 4]).toBe(qr.isDark(r, c));
    expect(cellSize(522, grid.length)).toBe(Math.floor(522 / grid.length));
  });

  it("wraps a long name onto two lines, and makes it smaller when it still does not fit", () => {
    const measure = (s: string) => s.length * 10;
    expect(wrapLines("Riya Sharma", 200, measure)).toEqual(["Riya Sharma"]);
    expect(wrapLines("Mohammed Abdul Rahman Siddiqui", 200, measure)).toEqual(["Mohammed Abdul", "Rahman Siddiqui"]);
    expect(wrapLines("a b c d e f", 30, measure)).toEqual(["a b", "c d e f"]);
    const at = (s: string, px: number) => s.length * px * 0.5;
    expect(fitName("Riya Sharma", 400, at).px).toBe(46);
    const long = fitName("Venkatanarasimharajuvaripeta Subrahmanyam", 400, at);
    expect(long.px).toBeLessThan(46);
    expect(long.lines.length).toBeLessThanOrEqual(2);
  });
});

describe("finding the cards", () => {
  it("takes every student the filters find, page by page, and asks the server for their codes 200 at a time", async () => {
    const all = Array.from({ length: 450 }, (_, i) => student(i + 1));
    const asked: StudentQuery[] = [];
    const list = vi.fn(async (q: StudentQuery) => {
      asked.push(q);
      const from = q.before ? all.findIndex((s) => s.id === q.before) + 1 : 0;
      return all.slice(from, from + (q.limit ?? 50));
    });
    const codes = vi.fn(async (ids: string[]): Promise<StudentPass[]> =>
      ids.filter((id) => id !== "s7").map((id) => ({ studentId: id, rollNo: "", code: CODE })));
    const steps: string[] = [];
    const found = await gatherStudents({ stream: "BCA", year: 2, status: "active" }, (t) => steps.push(t), { list, codes });

    expect(list).toHaveBeenCalledTimes(3);
    expect(asked.every((q) => q.stream === "BCA" && q.year === 2 && q.status === "active" && q.limit === BATCH && q.sort === "roll")).toBe(true);
    expect(asked[1].before).toBe("s200");
    expect(codes.mock.calls.map((c) => c[0].length)).toEqual([200, 200, 50]);
    expect(found.files).toHaveLength(449);
    expect(found.skipped).toEqual([{ who: "26BCA007 Student 7", why: "The server gave no code." }]);
    expect(steps.at(-1)).toBe("Getting their codes… 450 of 450");
  });

  it("takes only teachers who can sign in, and lists those with no card instead of making one", async () => {
    const users = [
      user({ id: "a", name: "Zoya", teacherId: "t1" }),
      user({ id: "b", name: "Bina", teacherId: "t2" }),
      user({ id: "c", name: "Office", teacherId: null }),
      user({ id: "d", name: "Gone", teacherId: "t3", active: false }),
      user({ id: "e", name: "Above", teacherId: "t4" }),
    ];
    expect(teacherAccounts(users).map((u) => u.name)).toEqual(["Above", "Bina", "Zoya"]);
    const view = vi.fn(async (id: string) => {
      if (id === "e") throw new Error("You cannot act on an account above your own.");
      return id === "b" ? null : { payload: `CTS1:${id}`, cardCode: "AB12" };
    });
    const found = await gatherTeachers(users, () => undefined, view);
    expect(view.mock.calls.map((c) => c[0]).sort()).toEqual(["a", "b", "e"]);
    expect(found.files.map((f) => f.face.payload)).toEqual(["CTS1:a"]);
    expect(found.skipped).toEqual([
      { who: "Above", why: "You cannot act on an account above your own." },
      { who: "Bina", why: expect.stringMatching(/No card to show yet/) },
    ]);
  });
});

describe("saving", () => {
  const face = { payload: "1", name: "A", line: "", code: null };
  const files: CardFile[] = [
    { folder: ["Students", "BCA 2 A"], file: "one.png", face },
    { folder: ["Students", "BCA 2 A"], file: "two.png", face },
    { folder: ["Teachers"], file: "three.png", face },
  ];

  it("writes into the picked folder, one folder per class, inside the dated folder", async () => {
    const written: string[] = [];
    const made: string[] = [];
    const dir = (path: string): FolderHandle => ({
      name: path || "Documents",
      async getDirectoryHandle(n) { made.push(`${path}/${n}`); return dir(`${path}/${n}`); },
      async getFileHandle(n) {
        return { async createWritable() { return { async write() { written.push(`${path}/${n}`); }, async close() { /* */ } }; } };
      },
    });
    const sink = folderSink(dir(""), "QR cards 2026-10-10");
    const saved = await saveAll(files, sink, async () => new Blob(["png"]), () => undefined);
    expect(saved).toBe(3);
    expect(written).toEqual([
      "/QR cards 2026-10-10/Students/BCA 2 A/one.png",
      "/QR cards 2026-10-10/Students/BCA 2 A/two.png",
      "/QR cards 2026-10-10/Teachers/three.png",
    ]);
    // Each folder is made once, however many cards go in it.
    expect(made.filter((m) => m.endsWith("/BCA 2 A"))).toHaveLength(1);
    expect(await sink.finish()).toMatch(/In “Documents”, in the folder “QR cards 2026-10-10”/);
  });

  it("stops between cards when asked, and a .zip is one download with every card in its folder", async () => {
    let n = 0;
    const saved = await saveAll(files, zipSink("x", () => undefined), async () => new Blob(["p"]), () => { n++; }, () => n >= 1);
    expect(saved).toBe(1);

    const download = vi.fn();
    const sink = zipSink("QR cards 2026-10-10", download);
    await saveAll(files, sink, async () => new Blob(["png"]), () => undefined);
    await sink.finish();
    expect(download).toHaveBeenCalledTimes(1);
    const [blob, name] = download.mock.calls[0] as [Blob, string];
    expect(name).toBe("QR cards 2026-10-10.zip");
    const text = new TextDecoder().decode(new Uint8Array(await blob.arrayBuffer()));
    expect(text).toContain("QR cards 2026-10-10/Students/BCA 2 A/one.png");
    expect(text).toContain("QR cards 2026-10-10/Teachers/three.png");
  });
});

describe("the window", () => {
  it("says what will be saved, and offers a .zip where the browser cannot write into a folder", () => {
    const none = () => undefined;
    const intro = renderToStaticMarkup(<Intro folderOk={false}><p>One picture for each student.</p></Intro>);
    expect(intro).toContain("One picture for each student.");
    expect(intro).toMatch(/cannot save into a folder/);
    const zipOnly = renderToStaticMarkup(<Choices folderOk={false} onSave={none} onClose={none} />);
    expect(zipOnly).toContain("Download a .zip");
    expect(zipOnly).not.toContain("Choose a folder");

    expect(renderToStaticMarkup(<Intro folderOk><p>x</p></Intro>)).not.toMatch(/cannot save into a folder/);
    const both = renderToStaticMarkup(<Choices folderOk onSave={none} onClose={none} />);
    expect(both).toContain("Choose a folder");
    expect(both).toContain("Download a .zip");
  });

  it("lists who was not saved and why, and says where the rest went", () => {
    const html = renderToStaticMarkup(<Outcome saved={12} where="In “Documents”, in the folder “QR cards 2026-10-10”." stopped={false}
      skipped={[{ who: "Bina", why: "No card to show yet." }]} />);
    expect(html).toContain("12 cards saved. 1 could not be saved");
    expect(html).toContain("QR cards 2026-10-10");
    expect(html).toContain("<b>Bina</b>");
    expect(renderToStaticMarkup(<Outcome saved={0} where={null} stopped skipped={[]} />)).toContain("Stopped. Nothing was saved.");
  });
});
