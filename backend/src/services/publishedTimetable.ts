import { TimetableStage } from "@prisma/client";
import type { Timetable } from "@core";
import { prisma } from "../db/client.js";
import { mapDbToTimetable } from "./timetables/repository.js";
import { cached } from "../cache/index.js";

/**
 * The published timetable, read and parsed once and then kept until it changes.
 *
 * Every call still asks the database which row is published and at which version
 * (one indexed single-row lookup, served by `Timetable_single_published_idx`, itself held
 * by the read cache until a Timetable write), so a publish, rename or new version is seen at once.
 * Only the ~75 KB row itself is re-read and parsed when that key changes. Callers that
 * arrive while it loads share the one load.
 *
 * The timetable handed out is frozen: it is shared by every request, so nobody may
 * change it. Copy before changing.
 */
type Loaded = { key: string; timetable: Timetable };

let current: Loaded | null = null;
let loading: { key: string; promise: Promise<Timetable | null> } | null = null;

export async function publishedTimetable(): Promise<Timetable | null> {
  // The head itself is held by the read cache (cleared on any Timetable write, 10 min at most
  // for a write from outside this process; run one server process, see LAUNCH-CHECKLIST).
  const head = await cached("timetables:published-head", () => prisma.timetable.findFirst({
    where: { stage: TimetableStage.PUBLISHED },
    select: { id: true, version: true, updatedAt: true },
  }));
  if (!head) return null;
  const key = `${head.id}:${head.version}:${head.updatedAt.getTime()}`;
  if (current?.key === key) return current.timetable;
  if (loading?.key === key) return loading.promise;

  const promise = (async () => {
    const row = await prisma.timetable.findUnique({ where: { id: head.id } });
    // Unpublished between the two reads: nothing is published now.
    if (!row || row.stage !== TimetableStage.PUBLISHED) return null;
    // Changed between the two reads: hand back what is there now, but keep it only
    // if it is the version the head lookup saw.
    const timetable = deepFreeze(mapDbToTimetable(row));
    const rowKey = `${row.id}:${row.version}:${row.updatedAt.getTime()}`;
    if (rowKey === key) current = { key, timetable };
    return timetable;
  })();
  loading = { key, promise };
  try {
    return await promise;
  } finally {
    if (loading?.promise === promise) loading = null;
  }
}

/**
 * Work out something from the published timetable once per version, e.g. a map of
 * teachers by id. `name` must be unique per kind of result; the result is kept as long
 * as that timetable is the cached one, and is frozen like the timetable.
 */
const derived = new WeakMap<Timetable, Map<string, unknown>>();
export function fromTimetable<T>(tt: Timetable, name: string, make: (tt: Timetable) => T): T {
  let byName = derived.get(tt);
  if (!byName) derived.set(tt, (byName = new Map()));
  if (!byName.has(name)) byName.set(name, deepFreeze(make(tt)));
  return byName.get(name) as T;
}

/** Tests only: forget the cached timetable. */
export function forgetPublishedTimetable() {
  current = null;
  loading = null;
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    // A frozen Map can still be .set(); at least its entries cannot be changed.
    const inner = value instanceof Map ? [...value.values()] : Object.values(value as Record<string, unknown>);
    for (const v of inner) deepFreeze(v);
  }
  return value;
}
