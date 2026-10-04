import { DEFAULT_RULES } from "../../domain/rules";
import { DEFAULT_PERMISSIONS, hashPassword, seedPasswordFor } from "../../domain/auth";
import {
  loadCsSchoolConfig,
  type Teacher, type Timetable, type TimetableConfig, type User,
} from "../../domain/types";
import type { DataAdapter, Snapshot, Unsubscribe } from "./types";

/**
 * v2 holds only the School of Computer Science. The old college-wide snapshot is
 * left untouched under `timetable-studio.v1` (and its source in
 * `archive/other-schools-2026-09-15/`) so it can be brought back later.
 */
const KEY = "timetable-studio.v2";
const CHANNEL = "timetable-studio";

export const uid = (p: string) => `${p}_${Math.random().toString(36).slice(2, 9)}`;
export const now = () => new Date().toISOString();

/**
 * A teacher's sign-in name is their id without the title (`dr-ravi` -> `ravi`).
 * `dev` and `registrar` are reserved; a clash falls back to the full id, then to a
 * numeric suffix.
 */
function teacherUsername(t: Teacher, taken: Set<string>): string {
  const slug = (v: string) => v.toLowerCase().replace(/[^a-z0-9]+/g, "");
  const base = slug(t.id.replace(/^(dr|mr|ms|fr|sr)-/, "")) || slug(t.id);
  for (const candidate of [base, slug(t.id)]) {
    if (candidate && !taken.has(candidate)) { taken.add(candidate); return candidate; }
  }
  let n = 2;
  while (taken.has(`${base}${n}`)) n += 1;
  taken.add(`${base}${n}`);
  return `${base}${n}`;
}

async function buildSeed(): Promise<Snapshot> {
  const data = loadCsSchoolConfig();
  const setup = (): TimetableConfig => structuredClone({
    ...data,
    streams: data.streams.map((s) => ({ ...s, managerUserId: s.managerUserId ?? null })),
    rules: DEFAULT_RULES,
  });
  const base = setup();

  // Nothing is copied from any earlier timetable: the week starts empty and is generated.
  const draft: Timetable = {
    id: "tt_cs_draft",
    name: "School of CS — 2026–27 (Jul–Dec)",
    note: "",
    status: "draft",
    version: 1,
    createdAt: now(),
    updatedAt: now(),
    createdBy: "registrar",
    basedOnId: null,
    basedOnName: null,
    configFromId: null,
    configFromName: null,
    cells: {},
    config: setup(),
    lastGeneration: null,
  };

  const mk = async (
    username: string, name: string, role: User["role"], teacherId: string | null,
  ): Promise<User> => {
    const id = uid("usr");
    return {
      id,
      username,
      name,
      email: `${username}@sxcmt.edu.in`,
      role,
      passwordHash: await hashPassword(seedPasswordFor(username)),
      mustChangePassword: false,
      teacherId,
      lastLoginAt: null,
      active: true,
      // The dev lives in the dark console; everyone else opens on the plain light one.
      theme: role === "dev" ? "dark" : "light",
      qrCode: `CTSDEV1:${id}`,
    };
  };

  const users: User[] = [
    await mk("dev", "System Developer", "dev", null),
    await mk("registrar", "Fr. Registrar", "registrar", null),
  ];
  // Teachers from other departments have no account; they are always available.
  for (const t of base.teachers.filter((t) => !t.pool)) {
    const username = teacherUsername(t, new Set(users.map((u) => u.username)));
    users.push(await mk(username, t.name, "teacher", t.id));
  }

  return {
    streams: base.streams,
    sections: base.sections,
    teachers: base.teachers,
    rooms: base.rooms,
    subjects: base.subjects,
    batchSubjects: base.batchSubjects,
    timetables: [draft],
    activeTimetableId: draft.id,
    rules: DEFAULT_RULES,
    users,
    permissions: DEFAULT_PERMISSIONS,
    substitutions: [],
    audit: [],
  };
}

export class MockAdapter implements DataAdapter {
  private snapshot: Snapshot | null = null;
  private listeners = new Set<(s: Snapshot) => void>();
  private channel: BroadcastChannel | null =
    typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(CHANNEL) : null;

  constructor() {
    this.channel?.addEventListener("message", () => {
      const raw = localStorage.getItem(KEY);
      if (!raw) return;
      this.snapshot = JSON.parse(raw) as Snapshot;
      for (const l of this.listeners) l(this.snapshot);
    });
  }

  async load(): Promise<Snapshot> {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      try {
        this.snapshot = JSON.parse(raw) as Snapshot;
        return this.snapshot;
      } catch {
        /* fall through and reseed */
      }
    }
    this.snapshot = await buildSeed();
    localStorage.setItem(KEY, JSON.stringify(this.snapshot));
    return this.snapshot;
  }

  async save(patch: Partial<Snapshot>): Promise<Snapshot> {
    const next = { ...(this.snapshot as Snapshot), ...patch };
    this.snapshot = next;
    localStorage.setItem(KEY, JSON.stringify(next));
    this.channel?.postMessage("changed");
    return next;
  }

  async reset(): Promise<Snapshot> {
    localStorage.removeItem(KEY);
    this.snapshot = await buildSeed();
    localStorage.setItem(KEY, JSON.stringify(this.snapshot));
    this.channel?.postMessage("changed");
    return this.snapshot;
  }

  subscribe(onChange: (s: Snapshot) => void): Unsubscribe {
    this.listeners.add(onChange);
    return () => this.listeners.delete(onChange);
  }
}
