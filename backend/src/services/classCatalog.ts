import { prisma } from "../db/client.js";
import { log } from "../log/logger.js";
import { recordAudit } from "./audit.js";
import { publishedTimetable } from "./publishedTimetable.js";

/**
 * The classes of the college, kept as stable rows (Stream → Section) so a
 * student can point at one and keep pointing at it when a new timetable is made.
 * A timetable's own class ids change with every timetable; a stream's code, a
 * year and a class letter do not.
 *
 * The published timetable is the only source. `syncCatalog` adds the streams
 * and classes it has, and marks a class "retired" when the published timetable
 * stops having it. It never deletes: students may still be there, and a
 * retired class comes back by itself if a later timetable has it again.
 * Names stay in the timetable ("BCA 3rd sem · A (DS)"); the catalogue holds only
 * the code, the year and the letter.
 */

const STREAM_CODE = /^[A-Z]{2,6}$/;

export type SyncReport = {
  streamsAdded: number;
  sectionsAdded: number;
  sectionsRetired: number;
  sectionsRestored: number;
  /** Timetable classes that could not be filed (no valid stream code, or a letter used twice). */
  unmatched: string[];
};

type Wanted = { code: string; year: number; label: string; classId: string; className: string };

function wantedFrom(config: { streams: { id: string; name: string; code: string; durationYears?: number }[]; sections: { id: string; name: string; program: string; year: number; section: string }[] }) {
  const streams = new Map<string, { name: string; durationYears: number }>();
  const classes: Wanted[] = [];
  const unmatched: string[] = [];
  const seen = new Set<string>();
  for (const s of config.sections) {
    const st = config.streams.find((x) => x.id === s.program || x.name === s.program);
    const code = String(st?.code ?? "").trim().toUpperCase();
    const label = String(s.section ?? "").trim().toUpperCase();
    if (!st || !STREAM_CODE.test(code) || !label || !Number.isInteger(s.year) || s.year < 1) {
      unmatched.push(s.name);
      continue;
    }
    const key = `${code}|${s.year}|${label}`;
    if (seen.has(key)) {
      unmatched.push(`${s.name} (class letter ${label} is used twice in year ${s.year})`);
      continue;
    }
    seen.add(key);
    const had = streams.get(code);
    streams.set(code, { name: st.name, durationYears: Math.max(had?.durationYears ?? 0, st.durationYears ?? 3, s.year) });
    classes.push({ code, year: s.year, label, classId: s.id, className: s.name });
  }
  return { streams, classes, unmatched };
}

// What the published timetable calls each catalogue class, kept until the timetable changes.
type ClassNames = Map<string, { classId: string; className: string }>;
let cached: { key: string; names: ClassNames } | null = null;

/**
 * For each catalogue section the published timetable has: its timetable class id
 * and name. Re-read only when the published timetable or its version changes.
 */
export async function publishedClassNames(): Promise<ClassNames> {
  const tt = await publishedTimetable();
  if (!tt) return new Map();
  const key = `${tt.id}:${tt.version}:${tt.updatedAt}`;
  if (cached?.key === key) return cached.names;
  const { classes } = wantedFrom(tt.config);
  const sections = await prisma.section.findMany({ select: { id: true, yearNumber: true, label: true, stream: { select: { code: true } } } });
  const idOf = new Map(sections.map((s) => [`${s.stream.code}|${s.yearNumber}|${s.label}`, s.id]));
  const names: ClassNames = new Map();
  for (const c of classes) {
    const id = idOf.get(`${c.code}|${c.year}|${c.label}`);
    if (id) names.set(id, { classId: c.classId, className: c.className });
  }
  cached = { key, names };
  return names;
}

/** Bring the catalogue in line with the published timetable. Safe to run any time, as often as wanted. */
export async function syncCatalog(actorUserId?: string): Promise<SyncReport> {
  const empty: SyncReport = { streamsAdded: 0, sectionsAdded: 0, sectionsRetired: 0, sectionsRestored: 0, unmatched: [] };
  const tt = await publishedTimetable();
  if (!tt) return empty;
  const { streams, classes, unmatched } = wantedFrom(tt.config);

  const report = await prisma.$transaction(async (tx) => {
    const r: SyncReport = { ...empty, unmatched };
    const haveStreams = new Map((await tx.stream.findMany()).map((s) => [s.code, s]));
    for (const [code, s] of streams) {
      if (haveStreams.has(code)) continue;
      haveStreams.set(code, await tx.stream.create({ data: { code, name: s.name, durationYears: s.durationYears } }));
      r.streamsAdded++;
    }
    const have = new Map((await tx.section.findMany()).map((s) => [`${s.streamId}|${s.yearNumber}|${s.label}`, s]));
    const wanted = new Set<string>();
    for (const c of classes) {
      const stream = haveStreams.get(c.code)!;
      const key = `${stream.id}|${c.year}|${c.label}`;
      wanted.add(key);
      const sec = have.get(key);
      if (!sec) {
        await tx.section.create({ data: { streamId: stream.id, yearNumber: c.year, label: c.label } });
        r.sectionsAdded++;
      } else if (sec.retiredAt) {
        await tx.section.update({ where: { id: sec.id }, data: { retiredAt: null } });
        r.sectionsRestored++;
      }
    }
    const gone = [...have].filter(([key, s]) => !wanted.has(key) && !s.retiredAt).map(([, s]) => s.id);
    if (gone.length) {
      await tx.section.updateMany({ where: { id: { in: gone } }, data: { retiredAt: new Date() } });
      r.sectionsRetired = gone.length;
    }
    return r;
  });

  cached = null;
  const changed = report.streamsAdded + report.sectionsAdded + report.sectionsRetired + report.sectionsRestored > 0;
  if (changed) {
    await recordAudit({ action: "catalog.sync", actorUserId, targetType: "Timetable", targetId: tt.id, detail: { ...report, unmatched: report.unmatched.length } });
  }
  if (report.unmatched.length) {
    log.warn("catalog.unmatched", `${report.unmatched.length} class(es) of the published timetable could not be filed`, { unmatched: report.unmatched.slice(0, 10) });
  }
  return report;
}
