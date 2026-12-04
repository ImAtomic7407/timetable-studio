import {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState,
  type ReactNode,
} from "react";
import { adapter, type Snapshot } from "../data/adapter";
import { uid, now } from "../data/adapter/mockAdapter";
import { evaluate, byCell } from "../domain/rules";
import { can, defaultPasswordFor, hashPassword, TIMETABLE_SCOPE } from "../domain/auth";
import { ROLE_HOME, ROLE_ROUTES } from "../shell/nav";
import { routesFor } from "../domain/tabAccess";
import { stepBack, usePlaces } from "../ui/places";
import { samePlace, toRoute, type OfficePlace, type Thing } from "../ui/things";
import {
  DAYS, PERIODS, CONFIG_KEYS, cellKey, emptyCell, gridEditable, configEditable,
  applyFixedBlocks, isFixedSlot, parseCellKey,
  type BatchSubject, type Cell, type CellKey, type Day, type Period, type Permission,
  type Room, type Rule, type Section, type Stream, type Subject, type Teacher, type VariationRequest,
  type Theme, type Timetable, type TimetableConfig, type User, type Violation,
} from "../domain/types";
import { isBackendDomain, getTeacherPort, getAuthPort, getUserPort, getRoomPort, getStreamPort, getSubjectPort, getSectionPort, getSubstitutionPort } from "../data/domains/registry";
import { useServerTimetables } from "./serverTimetables";
import { mayChangeTimetable } from "../features/timetables/editRights";
import { apiRequest, getToken, setToken } from "../data/api/apiClient";
import { useLive } from "../data/api/live";
import { viewAsStudent as openStudentView, type Student } from "../data/api/students";
import { viewApi } from "../features/studentApp/studentApi";
import { describeOutcome, filledTheWeek, succeeded } from "../domain/generation";
import type { ThemePref } from "@core/types";
import { LAST_LOOK, lastLook, lookFor, prefOf, takeOldChoice } from "./theme";
import { mayLoadOfficeLists } from "./officeLists";
import { birthCheckWanted, rememberOnPhone, unlockFromVault } from "../native/phoneVault";
import { wipePerson } from "../native/vault";

export type ViewMode = "wall" | "section" | "teacher";
export type { ThemePref } from "@core/types";
/** Below this width the sidebar floats over the page instead of taking a column. */
export const PHONE = "(max-width: 760px)";
export type SidebarMode = "expanded" | "rail" | "hidden";
export type Overlay = "labs" | "conflicts" | "locked" | "free" | "rooms";
export type Route =
  | "overview" | "myweek" | "classes"
  | "editor" | "timetables" | "teachers" | "preferences" | "eligibility"
  | "streams" | "sections" | "subjects" | "batch" | "rooms"
  | "rules" | "conflicts" | "variations" | "attendance" | "records" | "leave" | "myleave" | "substitutions" | "messages" | "reports"
  | "students" | "studentcodes" | "material" | "notices" | "library"
  | "users" | "audit" | "wording" | "notifyctl" | "logs" | "settings";

type Toast = { id: string; text: string; tone: "ok" | "bad" | "info" };

type HistoryEntry = { cells: Record<CellKey, Cell>; label: string };

type Store = ReturnType<typeof useStoreValue>;
const Ctx = createContext<Store | null>(null);

/** Splits a patch into the parts that belong to the timetable's setup and the rest. */
function splitConfig(patch: Partial<Snapshot>) {
  const config: Partial<TimetableConfig> = {};
  const rest: Partial<Snapshot> = {};
  for (const [k, v] of Object.entries(patch)) {
    if ((CONFIG_KEYS as readonly string[]).includes(k)) (config as Record<string, unknown>)[k] = v;
    else (rest as Record<string, unknown>)[k] = v;
  }
  return { config, rest, touchesConfig: Object.keys(config).length > 0 };
}

/** Anything a domain port stores is addressed by its id. */
type Identified = { id: string };

/** The slice of every domain port that a write goes through. */
type DomainPort<T extends Identified> = {
  list(): Promise<T[]>;
  create(input: Omit<T, "id">): Promise<T>;
  update(id: string, patch: Partial<T>): Promise<T>;
  remove(id: string): Promise<void>;
};

/**
 * Which port owns each list the backend can take over. Adding a domain is one
 * line here plus its port — nothing in the save path changes. Timetables are not
 * a list of rows to sync: they are edited slot by slot, so `useServerTimetables`
 * owns them instead.
 */
const DOMAIN_PORTS = {
  teachers: getTeacherPort,
  rooms: getRoomPort,
  streams: getStreamPort,
  subjects: getSubjectPort,
  sections: getSectionPort,
  users: getUserPort,
  substitutions: getSubstitutionPort,
} as const;
type DomainKey = keyof typeof DOMAIN_PORTS;

/** Lists not everyone may read. Anything unlisted is readable by any signed-in account. */
const READ_NEEDS: Partial<Record<DomainKey, Permission>> = { users: "users.manage" };
const DOMAIN_KEYS = Object.keys(DOMAIN_PORTS) as DomainKey[];

/**
 * Sends one list's change through its port and returns the list as the port now
 * holds it. A save carries a single row's edit, so the first difference found is
 * that edit.
 */
async function syncDomainList<T extends Identified>(
  port: DomainPort<T>, current: T[], target: T[],
): Promise<T[]> {
  if (target.length > current.length) {
    const added = target.find((x) => !current.some((c) => c.id === x.id));
    if (!added) return current;
    const saved = await port.create(added as Omit<T, "id">);
    return [...current, saved];
  }
  if (target.length < current.length) {
    const removed = current.find((c) => !target.some((x) => x.id === c.id));
    if (!removed) return current;
    await port.remove(removed.id);
    return current.filter((x) => x.id !== removed.id);
  }
  const changed = target.find((x) => {
    const old = current.find((c) => c.id === x.id);
    return !old || JSON.stringify(old) !== JSON.stringify(x);
  });
  if (!changed) return current;
  const saved = await port.update(changed.id, changed);
  return current.map((x) => (x.id === saved.id ? saved : x));
}

/** What the student's screen shows: who, and where they are placed. */
/** Staff looking at a student's page. `token` is the student's short sign-in for it: kept in memory only, ended on close. */
export type StudentViewing = { name: string; rollNo: string; className: string; status: Student["status"]; token: string };

function useStoreValue() {
  /**
   * What the adapter actually stores. Setup lives inside each timetable, so the
   * `snap` handed to pages below is this with the open timetable's setup laid
   * over it — every page keeps reading `snap.teachers`, `snap.rooms` and so on,
   * and gets the open timetable's version of them.
   */
  const [storedSnap, setSnap] = useState<Snapshot | null>(null);
  const [ready, setReady] = useState(false);

  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [impersonating, setImpersonating] = useState<User | null>(null);
  /** A student's own screen, opened from Users & roles. The staff session stays; closing it comes back to the page. */
  const [studentView, setStudentView] = useState<StudentViewing | null>(null);
  const viewing = useRef(studentView);
  viewing.current = studentView;
  /** Ends the student's short sign-in for "View as" (it runs out on its own in 30 min anyway). */
  const endStudentView = useCallback(() => {
    const v = viewing.current;
    if (v) void viewApi(v.token).end().catch(() => { /* already over */ });
    setStudentView(null);
  }, []);
  /**
   * What the backend says this session holds. When `auth` is a backend domain
   * this — not the app's local matrix — decides what the person may do, so a
   * role means the same thing on both sides of the wire.
   */
  const [grantedPermissions, setGrantedPermissions] = useState<Permission[] | null>(null);
  /** The server's own permission names for this sign-in: they decide which tabs open. */
  const [serverKeys, setServerKeys] = useState<string[] | null>(null);

  /** Where the person is: page, narrowing and open card, kept in the browser's history so back returns to each in turn. */
  const places = usePlaces<OfficePlace>("office", { route: "editor" }, samePlace);
  const wantedRoute = places.place.route;
  const { go: goPlace, restart: restartPlaces } = places;
  /** A sign-in, sign-out or "view as": start a fresh trail, nothing of the last person's behind it. */
  const setWantedRoute = useCallback((r: Route) => restartPlaces({ route: r }), [restartPlaces]);
  const [sidebarMode, setSidebarMode] = useState<SidebarMode>(() => (matchMedia(PHONE).matches ? "hidden" : "expanded"));
  /** Hiding the sidebar remembers how wide it was, so bringing it back is not a surprise. */
  const lastOpenSidebar = useRef<Exclude<SidebarMode, "hidden">>("expanded");
  const [viewMode, setViewMode] = useState<ViewMode>("wall");
  const [focusSectionId, setFocusSectionId] = useState<string | null>(null);
  const [focusTeacherId, setFocusTeacherId] = useState<string | null>(null);
  const [selection, setSelection] = useState<CellKey[]>([]);
  const [overlays, setOverlays] = useState<Set<Overlay>>(new Set(["conflicts"]));
  const [highlight, setHighlight] = useState<{ teacherId?: string; roomId?: string; subjectId?: string; labsOnly?: boolean }>({});
  const [zoom, setZoom] = useState(38);
  const [toasts, setToasts] = useState<Toast[]>([]);

  const past = useRef<HistoryEntry[]>([]);
  const future = useRef<HistoryEntry[]>([]);
  const [historyTick, setHistoryTick] = useState(0);

  const toast = useCallback((text: string, tone: Toast["tone"] = "info") => {
    const t = { id: uid("t"), text, tone };
    setToasts((prev) => [...prev, t]);
    setTimeout(() => setToasts((prev) => prev.filter((x) => x.id !== t.id)), 3200);
  }, []);

  /**
   * Each domain the backend owns replaces its local list. Those lists need a
   * session and the right to read them, so they are fetched once the server has
   * said who is signed in — after a sign-in or a restored session — and only the
   * ones that person may read. Asking earlier greeted the sign-in page with a
   * "not signed in" error; asking regardless got a teacher refused the accounts list.
   */
  const loadBackendLists = useCallback(async (granted: Permission[]) => {
    if (!getToken()) return;
    for (const key of DOMAIN_KEYS) {
      if (!isBackendDomain(key)) continue;
      const needs = READ_NEEDS[key];
      if (needs && !granted.includes(needs)) continue;
      try {
        const remote = await (DOMAIN_PORTS[key]() as DomainPort<Identified>).list();
        setSnap((s) => (s ? { ...s, [key]: remote } : s));
      } catch (err) {
        toast(`Could not load ${key} from the backend: ${err instanceof Error ? err.message : String(err)}`, "bad");
      }
    }
  }, [toast]);

  // Another account changed teachers, rooms, subjects, sections, streams or
  // accounts: reload them so every screen shows the same thing.
  useLive(["setup", "users"], () => {
    if (grantedPermissions && mayLoadOfficeLists(currentUser)) void loadBackendLists(grantedPermissions);
  });
  // A role's tabs or someone's role may have changed: read this sign-in's own
  // powers again, so the sidebar follows without signing out.
  useLive(["users"], () => {
    if (!serverKeys) return;
    getAuthPort().restore().then((res) => {
      if (!res || !res.ok) return;
      setCurrentUser(res.user);
      setGrantedPermissions(res.permissions);
      setServerKeys(res.serverKeys ?? null);
    }).catch(() => { /* next change will try again */ });
  });

  useEffect(() => {
    let live = true;
    adapter.load().then((s) => {
      if (!live) return;
      setSnap(s);
      setReady(true);
    });
    const off = adapter.subscribe((s) => setSnap(s));
    return () => { live = false; off(); };
  }, []);

  const commit = useCallback(async (patch: Partial<Snapshot>) => {
    const next = await adapter.save(patch);
    setSnap(next);
    return next;
  }, []);

  const effectiveUser = impersonating ?? currentUser;
  const role = effectiveUser?.role ?? "teacher";

  /**
   * With `timetables` on the server, the list and the open timetable come from
   * there and are laid over the local snapshot; everything else stays local.
   */
  const serverTimetables = isBackendDomain("timetables");
  const remote = useServerTimetables(serverTimetables && mayLoadOfficeLists(currentUser), currentUser?.username ?? null, toast, currentUser?.role === "registrar");
  const rawSnap = useMemo<Snapshot | null>(
    () => (storedSnap && serverTimetables
      ? { ...storedSnap, timetables: remote.timetables, activeTimetableId: remote.activeId }
      : storedSnap),
    [storedSnap, serverTimetables, remote.timetables, remote.activeId],
  );

  /**
   * A role can only stand on a page its role owns. Clamping here rather than in
   * the sidebar means a stale route left over from another account — or from
   * stepping into someone else's view — lands on that role's home instead of
   * rendering a page they were never meant to see.
   */
  // A server sign-in opens the tabs its role's permissions open (the role builder
  // on Users & roles sets them); otherwise, and while viewing as someone, the fixed table.
  const keys = impersonating ? null : serverKeys;
  const teacherAccount = !!effectiveUser?.teacherId;
  const allowedRoutes = useMemo(
    () => (keys ? routesFor(keys, { teacher: teacherAccount }) : ROLE_ROUTES[role]),
    [keys, teacherAccount, role],
  );
  const home: Route = allowedRoutes.includes(ROLE_HOME[role]) ? ROLE_HOME[role] : allowedRoutes[0];
  const route: Route = allowedRoutes.includes(wantedRoute) ? wantedRoute : home;
  const setRoute = useCallback((r: Route, focus?: Record<string, string>) => goPlace(toRoute(r, focus)), [goPlace]);
  const goHome = useCallback(() => goPlace({ route: home }), [goPlace, home]);
  /** The card open over the page (a student, a teacher), and what the page is narrowed to. */
  const thing: Thing | null = places.place.route === route ? places.place.thing ?? null : null;
  const focus = places.place.route === route ? places.place.focus ?? null : null;
  const openThing = useCallback((t: Thing) => goPlace((p) => ({ ...p, thing: t })), [goPlace]);
  const hasThing = !!places.place.thing;
  const closeThing = useCallback(() => {
    if (!hasThing) return;
    if (!stepBack()) goPlace(({ thing: _t, ...rest }) => rest, { replace: true });
  }, [goPlace, hasThing]);

  /** A teacher is only ever shown what is live; so is any role that may not read drafts. */
  const scope = keys ? (keys.includes("timetable.read") ? "all" : "published") : TIMETABLE_SCOPE[role];
  const visibleTimetables = useMemo(() => {
    const all = rawSnap?.timetables ?? [];
    return scope === "published" ? all.filter((t) => t.status === "published") : all;
  }, [rawSnap, scope]);

  const activeTimetable = useMemo(
    () => {
      const t = scope === "published"
        ? visibleTimetables[0] ?? null
        : rawSnap?.timetables.find((tt) => tt.id === rawSnap.activeTimetableId) ?? null;
      if (!t) return null;
      /**
       * The college's fixed Saturday blocks are part of every week, however the
       * week got here — a brand new draft, one copied from an older setup, one
       * imported before the blocks existed. Laying them on at read time means
       * no page has to remember them, and one that pre-dates them is corrected
       * the moment it is opened.
       */
      const withBlocks = applyFixedBlocks(t.config, t.cells);
      return withBlocks === t.cells ? t : { ...t, cells: withBlocks };
    },
    [rawSnap, scope, visibleTimetables],
  );
  /**
   * The grid takes edits in draft and finalized; the setup only in draft. On the
   * server a draft can also be closed to this person (only those listed may change it).
   */
  const mayChange = mayChangeTimetable(activeTimetable);
  const editable = gridEditable(activeTimetable) && mayChange;
  const setupEditable = configEditable(activeTimetable) && mayChange;

  /** Pages read this: the stored snapshot with the open timetable's setup on top. */
  const snap = useMemo<Snapshot | null>(
    () => (rawSnap && activeTimetable ? { ...rawSnap, ...activeTimetable.config } : rawSnap),
    [rawSnap, activeTimetable],
  );


  const log = useCallback((action: string, detail: string, base?: Snapshot) => {
    const s = base ?? snap;
    if (!s || !currentUser) return [];
    return [
      { id: uid("aud"), at: now(), actor: currentUser.username,
        onBehalfOf: impersonating?.username ?? null, action, detail },
      ...s.audit,
    ].slice(0, 400);
  }, [snap, currentUser, impersonating]);

  // ---------------------------------------------------------------- lookups
  const maps = useMemo(() => ({
    sections: new Map((snap?.sections ?? []).map((x) => [x.id, x] as const)),
    teachers: new Map((snap?.teachers ?? []).map((x) => [x.id, x] as const)),
    rooms: new Map((snap?.rooms ?? []).map((x) => [x.id, x] as const)),
    subjects: new Map((snap?.subjects ?? []).map((x) => [x.id, x] as const)),
    streams: new Map((snap?.streams ?? []).map((x) => [x.id, x] as const)),
    users: new Map((snap?.users ?? []).map((x) => [x.id, x] as const)),
  }), [snap]);


  const violations = useMemo<Violation[]>(() => {
    if (!snap || !activeTimetable) return [];
    return evaluate({
      cells: activeTimetable.cells,
      sections: snap.sections,
      subjects: Object.fromEntries(snap.subjects.map((s) => [s.id, s])),
      teachers: Object.fromEntries(snap.teachers.map((t) => [t.id, t])),
      batchSubjects: snap.batchSubjects,
      sharedRoomIds: new Set(snap.rooms.filter((r) => r.shared).map((r) => r.id)),
      labRoomIds: new Set(snap.rooms.filter((r) => r.kind === "lab").map((r) => r.id)),
      rules: Object.fromEntries(snap.rules.map((r) => [r.id, r])),
    });
  }, [snap, activeTimetable]);

  const violationsByCell = useMemo(() => byCell(violations), [violations]);

  /**
   * Light, dark or follow the device ("auto") is kept on the account, so the
   * same person gets the same look on every computer and phone (rules in
   * `theme.ts`). It is the choice of the person at the screen, not of someone
   * they are viewing as. Signed out, the browser keeps the last look it showed.
   */
  const pref: ThemePref = prefOf(currentUser?.theme, lastLook());
  const [deviceDark, setDeviceDark] = useState(() => matchMedia("(prefers-color-scheme: dark)").matches);
  useEffect(() => {
    const mq = matchMedia("(prefers-color-scheme: dark)");
    const on = () => setDeviceDark(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  const theme: Theme = lookFor(pref, deviceDark);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
    try { localStorage.setItem(LAST_LOOK, theme); } catch { /* private window */ }
  }, [theme]);

  const permitted = useCallback((p: Permission) => {
    if (!effectiveUser) return false;
    // Impersonation is the backend's own feature; until that is wired, standing
    // in for someone falls back to the local matrix for the role being viewed.
    if (grantedPermissions && !impersonating) return grantedPermissions.includes(p);
    if (!snap) return false;
    return can(snap.permissions, effectiveUser.role, p);
  }, [snap, effectiveUser, grantedPermissions, impersonating]);

  // ------------------------------------------------------------------- auth
  const handleSignInResult = useCallback(
    async (res: import("../data/domains/auth/authPort").SignInResult, mode: "password" | "qr" | "face", vault?: { secret: string; usesCard: boolean; birthDate: string | null }) => {
      if (!res.ok) return { ok: false as const, error: res.error, birth: res.birth, unreachable: res.unreachable };
      const user = res.user;
      setCurrentUser(user);
      setGrantedPermissions(isBackendDomain("auth") ? res.permissions : null);
      setServerKeys(isBackendDomain("auth") ? res.serverKeys ?? null : null);
      setWantedRoute(ROLE_HOME[user.role]);
      // A student has their own page and reads only /api/student; the office lists would all be refused.
      // So would they before the person chooses their own password: passwordChosen loads them then.
      if (mayLoadOfficeLists(user)) void loadBackendLists(res.permissions);

      if (snap) {
        const updated = { ...user, lastLoginAt: now() };
        await commit({
          users: snap.users.map((u) => (u.id === user.id ? updated : u)),
          audit: [
            {
              id: uid("aud"),
              at: now(),
              actor: user.username,
              onBehalfOf: null,
              action: mode === "qr" ? "auth.qr_signin" : mode === "face" ? "auth.face_signin" : "auth.signin",
              detail: `Signed in as ${user.role}`,
            },
            ...snap.audit,
          ],
        });
      }
      // The phone app keeps a vault for a student or teacher, so their day still opens when the college can't be reached.
      if (vault) void rememberOnPhone({ who: user, ...vault, markKey: res.markKey, user: { user, permissions: res.permissions, serverKeys: res.serverKeys } }).catch(() => {});
      return { ok: true as const, mustChange: res.mustChange, user };
    },
    [snap, commit, loadBackendLists]
  );


  // A sign-in held for the date of birth: what the vault will be made from once it is given (memory only).
  const heldSignIn = useRef<{ secret: string; usesCard: boolean; mode: "password" | "qr" } | null>(null);

  const signIn = useCallback(
    async (username: string, password: string) => {
      const port = getAuthPort();
      // On the phone, a vault is about to be built unless this person already has one: ask for the date then.
      const birthCheck = await birthCheckWanted({ method: "password", username });
      const res = await port.signInWithPassword(username, password, { birthCheck });
      if (!res.ok && res.birth) heldSignIn.current = { secret: password, usesCard: false, mode: "password" };
      return handleSignInResult(res, "password", { secret: password, usesCard: false, birthDate: null });
    },
    [handleSignInResult]
  );

  const signInWithQr = useCallback(
    async (code: string) => {
      const port = getAuthPort();
      const birthCheck = await birthCheckWanted({ method: "card", code });
      const res = await port.signInWithQr(code, { birthCheck });
      if (!res.ok && res.birth) heldSignIn.current = { secret: code, usesCard: true, mode: "qr" };
      return handleSignInResult(res, "qr", { secret: code, usesCard: true, birthDate: null });
    },
    [handleSignInResult]
  );

  /** The date of birth for a held sign-in (password or card); on success the person is in and the vault is made. */
  const confirmBirth = useCallback(
    async (challenge: string, birthDate: string) => {
      const held = heldSignIn.current;
      const res = await getAuthPort().confirmBirth(challenge, birthDate);
      if (res.ok) heldSignIn.current = null;
      return handleSignInResult(res, held?.mode ?? "password", held ? { secret: held.secret, usesCard: held.usesCard, birthDate } : undefined);
    },
    [handleSignInResult]
  );

  /** Sign in with the phone's own saved sign-in (password or card code, and the date of birth), when the college can't be reached. */
  const unlockOnPhone = useCallback(
    async (secret: string, birthDate: string | null, method?: "password" | "card") => {
      const r = await unlockFromVault(secret, birthDate, method);
      if (!r.ok) {
        return {
          ok: false as const,
          wiped: r.reason === "wiped",
          error: r.reason === "wiped"
            ? "Too many tries. Sign in again with your username and password."
            : "That doesn't match. Check it and try again.",
        };
      }
      const saved = r.user as { user: User; permissions: Permission[]; serverKeys?: string[] };
      setToken(r.token);
      await handleSignInResult({ ok: true, user: saved.user, mustChange: false, permissions: saved.permissions, serverKeys: saved.serverKeys }, "password");
      return { ok: true as const };
    },
    [handleSignInResult]
  );

  const signInWithFace = useCallback(
    async (req: import("../data/domains/auth/authPort").FaceLoginRequest) => {
      const port = getAuthPort();
      const res = await port.signInWithFace(req);
      return handleSignInResult(res, "face");
    },
    [handleSignInResult]
  );


  const signOut = useCallback(() => {
    void getAuthPort().signOut();
    // Signing out of the phone app clears what it kept for the person ; unsent marks stay until they are sent.
    void wipePerson().catch(() => {});
    setCurrentUser(null);
    setImpersonating(null);
    endStudentView();
    setGrantedPermissions(null);
    setServerKeys(null);
    setWantedRoute("editor");
  }, [endStudentView]);

  /**
   * A reload should not be a sign-in. If the stored session still stands, the
   * backend hands back the same person and the same grants; if it has expired,
   * nothing happens and the sign-in page is shown as usual.
   */
  useEffect(() => {
    let live = true;
    getAuthPort().restore().then((res) => {
      if (!live || !res || !res.ok) return;
      setCurrentUser(res.user);
      setGrantedPermissions(isBackendDomain("auth") ? res.permissions : null);
      setServerKeys(isBackendDomain("auth") ? res.serverKeys ?? null : null);
      setWantedRoute(ROLE_HOME[res.user.role]);
      if (mayLoadOfficeLists(res.user)) void loadBackendLists(res.permissions);
    }).catch(() => { /* backend unreachable — sign in normally */ });
    return () => { live = false; };
  }, [loadBackendLists]);

  const changePassword = useCallback(async (plain: string) => {
    if (!snap || !currentUser) return false;
    const passwordHash = await hashPassword(plain);
    const updated = { ...currentUser, passwordHash, mustChangePassword: false };
    setCurrentUser(updated);
    await commit({
      users: snap.users.map((u) => (u.id === updated.id ? updated : u)),
      audit: log("auth.password", "Changed own password"),
    });
    toast("Password changed", "ok");
    return true;
  }, [snap, currentUser, commit, log, toast]);

  /**
   * The server took a new password; the session may now go on. The office lists
   * were held back until now (see mayLoadOfficeLists), so they load here; the
   * timetables follow by themselves once the flag is off.
   */
  const passwordChosen = useCallback(() => {
    const next = currentUser ? { ...currentUser, mustChangePassword: false } : null;
    setCurrentUser(next);
    toast("Password changed", "ok");
    if (grantedPermissions && mayLoadOfficeLists(next)) void loadBackendLists(grantedPermissions);
  }, [currentUser, grantedPermissions, loadBackendLists, toast]);

  /**
   * Light, dark or follow the device, saved on the account. While viewing as
   * someone, or before choosing one's own password, the change lasts only for
   * this sitting.
   */
  const setThemePref = useCallback(async (next: ThemePref) => {
    if (!currentUser || next === currentUser.theme) return;
    const updated = { ...currentUser, theme: next };
    setCurrentUser(updated);
    if (isBackendDomain("auth")) {
      // Viewing as someone, or before choosing one's own password, the server keeps it as it was.
      if (impersonating || currentUser.mustChangePassword) return;
      try {
        await apiRequest("/api/auth/me/theme", { method: "PUT", body: JSON.stringify({ theme: next }) });
      } catch {
        toast("The look changed here, but could not be saved to your account. It will go back next time.", "bad");
      }
    } else if (snap) {
      await commit({ users: snap.users.map((u) => (u.id === updated.id ? updated : u)) });
    }
  }, [currentUser, impersonating, snap, commit, toast]);
  const setThemeRef = useRef(setThemePref);
  setThemeRef.current = setThemePref;
  /** Carry over a look chosen on this browser before it was kept on the account. */
  useEffect(() => {
    if (!currentUser || impersonating || currentUser.mustChangePassword) return;
    const old = takeOldChoice(currentUser.id);
    if (old && old !== "light" && currentUser.theme === "light") void setThemeRef.current(old);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser?.id, currentUser?.mustChangePassword]);

  const resetPassword = useCallback(async (userId: string) => {
    if (!snap) return null;
    const target = snap.users.find((u) => u.id === userId);
    if (!target) return null;
    // With a server, the server makes a one-time password and is the only place it is set.
    if (isBackendDomain("users")) {
      try {
        const res = await apiRequest<{ password: string }>(`/api/users/${userId}/reset-password`, { method: "POST" });
        return res.password;
      } catch (err) {
        toast(err instanceof Error ? err.message : String(err), "bad");
        return null;
      }
    }
    const plain = defaultPasswordFor(target.username);
    const passwordHash = await hashPassword(plain);
    await commit({
      users: snap.users.map((u) => (u.id === userId ? { ...u, passwordHash, mustChangePassword: true } : u)),
      audit: log("users.reset", `Reset password for ${target.username}`),
    });
    toast(`${target.username} must now sign in with ${plain}`, "ok");
    return plain;
  }, [snap, commit, log, toast]);

  const impersonate = useCallback((userId: string) => {
    const target = snap?.users.find((u) => u.id === userId) ?? null;
    if (!target) return;
    setImpersonating(target);
    setWantedRoute(ROLE_HOME[target.role]);
    toast(`Viewing as ${target.name}`, "info");
  }, [snap, toast]);

  const stopImpersonating = useCallback(() => setImpersonating(null), []);

  const viewAsStudent = useCallback(async (student: Student) => {
    try {
      const { token } = await openStudentView(student.id); // the server notes who looked
      setStudentView({ name: student.name, rollNo: student.rollNo, className: student.className ?? `${student.stream} · year ${student.year} · ${student.section}`, status: student.status, token });
    } catch (e) {
      toast(e instanceof Error ? e.message : "Could not open the student's view", "bad");
    }
  }, [toast]);
  const stopViewingStudent = endStudentView;

  // -------------------------------------------------------------- timetable
  /** Puts the open timetable's grid wherever timetables live. */
  const storeCells = useCallback(async (cells: Record<CellKey, Cell>, prev: Record<CellKey, Cell>) => {
    if (!snap || !activeTimetable) return;
    if (serverTimetables) {
      await remote.saveCells(activeTimetable.id, cells, prev);
      return;
    }
    await commit({
      timetables: snap.timetables.map((t) =>
        t.id === activeTimetable.id ? { ...t, cells, updatedAt: now() } : t),
    });
  }, [snap, activeTimetable, serverTimetables, remote.saveCells, commit]);

  const writeCells = useCallback(async (
    cells: Record<CellKey, Cell>, label: string, prev: Record<CellKey, Cell>,
  ) => {
    if (!snap || !activeTimetable) return;
    past.current = [...past.current.slice(-49), { cells: prev, label }];
    future.current = [];
    setHistoryTick((n) => n + 1);
    await storeCells(cells, prev);
  }, [snap, activeTimetable, storeCells]);

  const updateCell = useCallback(async (key: CellKey, patch: Partial<Cell>, label = "Edited slot") => {
    if (!activeTimetable) return;
    if (!editable) { toast("This timetable is published — start a draft to edit", "bad"); return; }
    if (!permitted("grid.edit")) { toast("Your role cannot edit the grid", "bad"); return; }
    const at = parseCellKey(key);
    if (isFixedSlot(activeTimetable.config, at.sectionId, at.day, at.period)) {
      toast("The college set this period for the whole year — it cannot be changed here", "bad");
      return;
    }
    const prev = activeTimetable.cells;
    if (prev[key]?.locked && patch.locked === undefined) {
      toast("That slot is locked", "bad");
      return;
    }
    await writeCells({ ...prev, [key]: { ...(prev[key] ?? emptyCell()), ...patch } }, label, prev);
  }, [activeTimetable, editable, permitted, writeCells, toast]);

  const updateMany = useCallback(async (keys: CellKey[], patch: Partial<Cell>, label: string) => {
    if (!activeTimetable || !editable || !permitted("grid.edit")) return;
    const prev = activeTimetable.cells;
    const next = { ...prev };
    for (const k of keys) {
      const at = parseCellKey(k);
      if (isFixedSlot(activeTimetable.config, at.sectionId, at.day, at.period)) continue;
      if (!next[k]?.locked) next[k] = { ...(next[k] ?? emptyCell()), ...patch };
    }
    await writeCells(next, label, prev);
  }, [activeTimetable, editable, permitted, writeCells]);

  const clearCells = useCallback(async (keys: CellKey[]) => {
    await updateMany(keys, { subjectId: null, teacherId: null, roomId: null }, "Cleared slots");
  }, [updateMany]);

  const undo = useCallback(async () => {
    if (!snap || !activeTimetable || past.current.length === 0) return;
    const entry = past.current.pop()!;
    future.current = [...future.current, { cells: activeTimetable.cells, label: entry.label }];
    setHistoryTick((n) => n + 1);
    await storeCells(entry.cells, activeTimetable.cells);
  }, [snap, activeTimetable, storeCells]);

  const redo = useCallback(async () => {
    if (!snap || !activeTimetable || future.current.length === 0) return;
    const entry = future.current.pop()!;
    past.current = [...past.current, { cells: activeTimetable.cells, label: entry.label }];
    setHistoryTick((n) => n + 1);
    await storeCells(entry.cells, activeTimetable.cells);
  }, [snap, activeTimetable, storeCells]);

  // ------------------------------------------------- named timetable drafts
  const blankCells = useCallback((sections: Section[]) => {
    const cells: Record<CellKey, Cell> = {};
    for (const s of sections)
      for (const d of DAYS) for (const p of PERIODS) cells[cellKey(s.id, d as Day, p as Period)] = emptyCell();
    return cells;
  }, []);

  /**
   * A new draft picks two things independently: whose setup it starts from, and
   * whose grid. Copying the setup out of a published or finalized timetable is
   * the way to carry teachers, rooms, subjects and rules forward and then change
   * them freely, without touching the timetable they came from.
   */
  const newDraft = useCallback(async (
    name: string,
    opts: { from: string | null; configFrom?: string | null; note?: string; wholeCollege?: boolean },
  ) => {
    if (!rawSnap || !permitted("timetable.manage")) { toast("Your role cannot create timetables", "bad"); return null; }
    if (opts.wholeCollege && !serverTimetables) { toast("The whole college needs the server", "bad"); return null; }
    if (serverTimetables) {
      const created = await remote.act("create the draft", (p) => p.create(opts.wholeCollege
        ? { name: name.trim() || "Whole college draft", note: opts.note ?? "", fromId: null, configFromId: null, wholeCollege: true }
        : {
          name: name.trim() || "Untitled draft",
          note: opts.note ?? "",
          fromId: opts.from,
          // Setup falls back to the grid's source, then to whatever is open.
          configFromId: opts.configFrom ?? opts.from ?? activeTimetable?.id ?? null,
        }));
      if (!created) return null;
      remote.put(created);
      remote.open(created.id);
      past.current = []; future.current = []; setHistoryTick((n) => n + 1);
      toast(`“${created.name}” is now the working copy`, "ok");
      return created;
    }
    const find = (id: string | null | undefined) =>
      (id ? rawSnap.timetables.find((t) => t.id === id) ?? null : null);
    const source = find(opts.from);
    // Setup falls back to the grid's source, then to whatever is open.
    const cfgSource = find(opts.configFrom) ?? source ?? activeTimetable;
    const config: TimetableConfig = structuredClone(
      cfgSource?.config ?? {
        streams: rawSnap.streams, sections: rawSnap.sections, teachers: rawSnap.teachers,
        rooms: rawSnap.rooms, subjects: rawSnap.subjects,
        batchSubjects: rawSnap.batchSubjects, rules: rawSnap.rules,
        grid: (rawSnap as any).grid,
      });
    const draft: Timetable = {
      id: uid("tt"),
      name: name.trim() || "Untitled draft",
      note: opts.note ?? "",
      status: "draft",
      version: 1,
      createdAt: now(),
      updatedAt: now(),
      createdBy: effectiveUser?.username ?? "unknown",
      basedOnId: source?.id ?? null,
      basedOnName: source?.name ?? null,
      configFromId: cfgSource?.id ?? null,
      configFromName: cfgSource?.name ?? null,
      cells: source ? structuredClone(source.cells) : blankCells(config.sections),
      config,
      lastGeneration: null,
    };
    past.current = []; future.current = []; setHistoryTick((n) => n + 1);
    await commit({
      timetables: [...rawSnap.timetables, draft],
      activeTimetableId: draft.id,
      audit: log("timetable.create",
        `Created draft “${draft.name}” — grid ${source ? `from “${source.name}”` : "blank"}, `
        + `setup ${cfgSource ? `from “${cfgSource.name}”` : "from the current setup"}`),
    });
    toast(`“${draft.name}” is now the working copy`, "ok");
    return draft;
  }, [rawSnap, activeTimetable, permitted, effectiveUser, blankCells, commit, log, toast, serverTimetables, remote]);

  const saveTimetableAs = useCallback(async (name: string, note = "") => {
    if (!snap || !activeTimetable || !permitted("timetable.manage")) return null;
    if (serverTimetables) {
      const source = activeTimetable;
      const kept = await remote.act("keep the copy", async (p) => {
        const made = await p.create({
          name: name.trim() || `${source.name} copy`, note, fromId: source.id, configFromId: source.id,
        });
        return p.finalize(made.id);
      });
      if (!kept) { await remote.refresh(); return null; }
      remote.put(kept);
      remote.open(kept.id);
      toast(`Saved as “${kept.name}”`, "ok");
      return kept;
    }
    const copy: Timetable = {
      ...activeTimetable,
      id: uid("tt"),
      name: name.trim() || `${activeTimetable.name} copy`,
      note,
      status: "finalized",
      createdAt: now(),
      updatedAt: now(),
      createdBy: effectiveUser?.username ?? "unknown",
      basedOnId: activeTimetable.id,
      basedOnName: activeTimetable.name,
      configFromId: activeTimetable.id,
      configFromName: activeTimetable.name,
      cells: structuredClone(activeTimetable.cells),
      config: structuredClone(activeTimetable.config),
    };
    await commit({
      timetables: [...snap.timetables, copy],
      activeTimetableId: copy.id,
      audit: log("timetable.save", `Saved “${copy.name}”`),
    });
    toast(`Saved as “${copy.name}”`, "ok");
    return copy;
  }, [snap, activeTimetable, permitted, effectiveUser, commit, log, toast, serverTimetables, remote]);

  const patchTimetable = useCallback(async (id: string, patch: Partial<Timetable>, action: string, detail: string) => {
    if (!snap) return false;
    if (serverTimetables) {
      // The server keeps names and notes on the timetable itself; only the name is editable here.
      const name = patch.name;
      if (name === undefined) return false;
      const renamed = await remote.act("rename it", (p) => p.rename(id, name));
      if (renamed) remote.put(renamed);
      return !!renamed;
    }
    await commit({
      timetables: snap.timetables.map((t) => (t.id === id ? { ...t, ...patch, updatedAt: now() } : t)),
      audit: log(action, detail),
    });
    return true;
  }, [snap, commit, log, serverTimetables, remote]);

  const renameTimetable = useCallback(async (id: string, name: string) => {
    if (await patchTimetable(id, { name }, "timetable.rename", `Renamed to “${name}”`)) toast("Renamed", "ok");
  }, [patchTimetable, toast]);

  const duplicateTimetable = useCallback(async (id: string, name: string) => {
    if (!snap) return;
    const src = snap.timetables.find((t) => t.id === id);
    if (!src) return;
    if (serverTimetables) {
      const dup = await remote.act("duplicate it", (p) => p.duplicate(id, name));
      if (dup) { remote.put(dup); toast(`Duplicated as “${name}”`, "ok"); }
      return;
    }
    const copy: Timetable = {
      ...src, id: uid("tt"), name, status: "draft",
      createdAt: now(), updatedAt: now(),
      createdBy: effectiveUser?.username ?? "unknown",
      basedOnId: src.id, basedOnName: src.name,
      configFromId: src.id, configFromName: src.name,
      cells: structuredClone(src.cells),
      config: structuredClone(src.config),
    };
    await commit({
      timetables: [...snap.timetables, copy],
      audit: log("timetable.duplicate", `Duplicated “${src.name}” as “${name}”`),
    });
    toast(`Duplicated as “${name}”`, "ok");
  }, [snap, effectiveUser, commit, log, toast, serverTimetables, remote]);

  /**
   * Draft → finalized. The grid stays correctable, but the setup it was built
   * from is sealed from here on, so a finished product cannot quietly drift.
   */
  const finalizeTimetable = useCallback(async (id: string) => {
    if (!rawSnap || !permitted("timetable.manage")) { toast("Your role cannot finalize timetables", "bad"); return; }
    const target = rawSnap.timetables.find((t) => t.id === id);
    if (!target || target.status !== "draft") return;
    if (serverTimetables) {
      const done = await remote.act("finalize it", (p) => p.finalize(id));
      if (done) { remote.put(done); toast(`“${done.name}” is finalized — its setup is now sealed`, "ok"); }
      return;
    }
    await commit({
      timetables: rawSnap.timetables.map((t) =>
        t.id === id ? { ...t, status: "finalized" as const, updatedAt: now() } : t),
      audit: log("timetable.finalize", `Finalized “${target.name}” — setup sealed`),
    });
    toast(`“${target.name}” is finalized — its setup is now sealed`, "ok");
  }, [rawSnap, permitted, commit, log, toast, serverTimetables, remote]);

  /** Finalized → draft, when the setup needs opening again. */
  const reopenAsDraft = useCallback(async (id: string) => {
    if (!rawSnap || !permitted("timetable.manage")) { toast("Your role cannot reopen timetables", "bad"); return; }
    const target = rawSnap.timetables.find((t) => t.id === id);
    if (!target) return;
    if (target.status !== "finalized") {
      toast("Only a finalized timetable can be reopened — duplicate a published one instead", "bad");
      return;
    }
    if (serverTimetables) {
      const done = await remote.act("reopen it", (p) => p.reopen(id));
      if (done) { remote.put(done); toast(`“${done.name}” is a draft again`, "ok"); }
      return;
    }
    await commit({
      timetables: rawSnap.timetables.map((t) =>
        t.id === id ? { ...t, status: "draft" as const, updatedAt: now() } : t),
      audit: log("timetable.reopen", `Reopened “${target.name}” as a draft`),
    });
    toast(`“${target.name}” is a draft again`, "ok");
  }, [rawSnap, permitted, commit, log, toast, serverTimetables, remote]);

  /**
   * Pulls the whole setup out of another timetable into the open draft. The
   * grid is left exactly as it is — only what it is built from changes.
   */
  const importConfigFrom = useCallback(async (sourceId: string) => {
    if (!rawSnap || !activeTimetable) return;
    if (!permitted("timetable.manage")) { toast("Your role cannot change the setup", "bad"); return; }
    if (!configEditable(activeTimetable)) {
      toast(`“${activeTimetable.name}” is ${activeTimetable.status} — reopen it as a draft first`, "bad");
      return;
    }
    const src = rawSnap.timetables.find((t) => t.id === sourceId);
    if (!src || src.id === activeTimetable.id) return;
    if (serverTimetables) {
      const done = await remote.act("import the setup", (p) => p.importConfig(activeTimetable.id, src.id));
      if (done) { remote.put(done); toast(`Setup imported from “${src.name}”`, "ok"); }
      return;
    }
    await commit({
      timetables: rawSnap.timetables.map((t) =>
        t.id === activeTimetable.id
          ? { ...t, config: structuredClone(src.config), configFromId: src.id,
              configFromName: src.name, updatedAt: now() }
          : t),
      audit: log("timetable.importConfig",
        `Imported the setup of “${src.name}” into “${activeTimetable.name}”`),
    });
    toast(`Setup imported from “${src.name}”`, "ok");
  }, [rawSnap, activeTimetable, permitted, commit, log, toast, serverTimetables, remote]);

  const publishTimetable = useCallback(async (id: string) => {
    if (!snap || !permitted("timetable.publish")) { toast("Your role cannot publish", "bad"); return; }
    const target = snap.timetables.find((t) => t.id === id);
    if (!target) return;
    if (target.status !== "finalized") {
      toast("Finalize it first — publishing only ever happens from a finalized timetable", "bad");
      return;
    }
    const hard = violations.filter((v) => v.severity === "hard").length;
    if (hard > 0 && id === snap.activeTimetableId) {
      toast(`${hard} hard conflict${hard === 1 ? "" : "s"} must be cleared first`, "bad");
      return;
    }
    if (serverTimetables) {
      // Publishing archives whatever was live, so the whole list is read back.
      if (await remote.act("publish it", (p) => p.publish(id))) {
        await remote.refresh();
        toast(`“${target.name}” is live`, "ok");
      }
      return;
    }
    await commit({
      timetables: snap.timetables.map((t) =>
        t.id === id ? { ...t, status: "published" as const, updatedAt: now() }
          : t.status === "published" ? { ...t, status: "archived" as const } : t),
      audit: log("timetable.publish", `Published “${target.name}”`),
    });
    toast(`“${target.name}” is live`, "ok");
  }, [snap, permitted, violations, commit, log, toast, serverTimetables, remote]);

  const deleteTimetable = useCallback(async (id: string) => {
    if (!snap || !permitted("timetable.manage")) return;
    const target = snap.timetables.find((t) => t.id === id);
    if (!target || target.status === "published") { toast("A published timetable cannot be deleted", "bad"); return; }
    if (serverTimetables) {
      if (await remote.act("delete it", (p) => p.remove(id)) === null) return;
      const left = await remote.refresh();
      if (snap.activeTimetableId === id && left[0]) remote.open(left[0].id);
      toast(`Deleted “${target.name}”`, "ok");
      return;
    }
    const rest = snap.timetables.filter((t) => t.id !== id);
    await commit({
      timetables: rest,
      activeTimetableId: snap.activeTimetableId === id ? rest[0]?.id ?? null : snap.activeTimetableId,
      audit: log("timetable.delete", `Deleted “${target.name}”`),
    });
    toast(`Deleted “${target.name}”`, "ok");
  }, [snap, permitted, commit, log, toast, serverTimetables, remote]);

  const openTimetable = useCallback(async (id: string) => {
    past.current = []; future.current = []; setHistoryTick((n) => n + 1);
    setSelection([]);
    if (serverTimetables) remote.open(id);
    else await commit({ activeTimetableId: id });
    setRoute("editor");
  }, [commit, serverTimetables, remote.open, setRoute]);

  /**
   * Rebuilds every unlocked slot of a draft on the server. The grid it replaced
   * goes onto the undo history, so a single undo brings the old week back.
   */
  const generateTimetable = useCallback(async (id: string) => {
    if (!permitted("timetable.manage")) { toast("Your role cannot generate timetables", "bad"); return null; }
    if (!serverTimetables) { toast("Generating needs the server — start it with the launcher", "bad"); return null; }
    const before = rawSnap?.timetables.find((t) => t.id === id)?.cells ?? {};
    const result = await remote.act("generate the week", (p) => p.generate(id));
    if (!result) return null;
    remote.put(result);
    const summary = result.lastGeneration;
    // The dialog may be closed by now, so the outcome always arrives as a message too.
    if (summary) toast(`“${result.name}”: ${describeOutcome(summary)}`, succeeded(summary) ? "ok" : "bad");
    // Whatever was placed replaced the old grid, so it can always be undone.
    if (summary && filledTheWeek(summary) && id === activeTimetable?.id) {
      past.current = [...past.current.slice(-49), { cells: before, label: "Generated the week" }];
      future.current = [];
      setHistoryTick((n) => n + 1);
    }
    return result;
  }, [permitted, serverTimetables, rawSnap, remote, activeTimetable, toast]);

  /**
   * Other ways to arrange the periods the person picked. Nothing is saved:
   * this only asks, and hands back what would change.
   */
  const askForVariations = useCallback(async (req: VariationRequest & { count?: number }) => {
    if (!activeTimetable) return null;
    if (!serverTimetables) { toast("Trying arrangements needs the server — start it with the launcher", "bad"); return null; }
    return remote.act("try a different arrangement", (p) => p.variations(activeTimetable.id, req));
  }, [activeTimetable, serverTimetables, remote, toast]);

  /**
   * Takes one of those arrangements. It goes in as an ordinary slot edit, so
   * undo brings the week straight back and redo puts it forward again.
   */
  const applyChanges = useCallback(async (changes: Record<CellKey, Cell>, label: string) => {
    if (!activeTimetable) return;
    if (!editable) { toast("This timetable is published — start a draft to edit", "bad"); return; }
    if (!permitted("grid.edit")) { toast("Your role cannot edit the grid", "bad"); return; }
    const prev = activeTimetable.cells;
    const next = { ...prev };
    for (const [key, cell] of Object.entries(changes)) {
      const at = parseCellKey(key);
      if (isFixedSlot(activeTimetable.config, at.sectionId, at.day, at.period)) continue;
      if (prev[key]?.locked) continue;
      next[key] = { ...cell };
    }
    await writeCells(next, label, prev);
  }, [activeTimetable, editable, permitted, writeCells, toast]);

  // --------------------------------------------------------------- entities
  /** Wide <-> icon rail. From hidden it simply reopens. */
  const toggleSidebarWidth = useCallback(() => {
    setSidebarMode((m) => {
      const next: SidebarMode = m === "expanded" ? "rail" : "expanded";
      lastOpenSidebar.current = next;
      return next;
    });
  }, []);
  /** Show <-> hide, restoring the width it had. */
  const toggleSidebarVisible = useCallback(() => {
    setSidebarMode((m) => (m === "hidden" ? lastOpenSidebar.current : "hidden"));
  }, []);

  /**
   * Every write from a settings page comes through here. Anything belonging to
   * the setup is redirected into the open timetable instead of the snapshot
   * root, and refused outright once that timetable has left draft.
   */
  const savePatch = useCallback(async (patch: Partial<Snapshot>, action: string, detail: string) => {
    if (!rawSnap) return;

    /**
     * Setup is sealed once a timetable leaves draft, and that rule is checked
     * before anything is written — a domain the backend owns is a different
     * place to keep the setup, never a way around the rule.
     */
    const { config, rest, touchesConfig } = splitConfig(patch);
    if (touchesConfig) {
      if (!activeTimetable) { toast("Open a timetable before changing its setup", "bad"); return; }
      if (!configEditable(activeTimetable)) {
        toast(`“${activeTimetable.name}” is ${activeTimetable.status} — its setup is sealed`, "bad");
        return;
      }
    }

    /**
     * Lists the backend owns go through their port first, and whatever the port
     * hands back is what this save commits. Everything else falls through to the
     * snapshot path below, so both modes end at the same single commit.
     */
    for (const key of DOMAIN_KEYS) {
      if (!patch[key] || !isBackendDomain(key)) continue;
      // With timetables on the server, setup lives inside the timetable, not in the relational tables.
      if (serverTimetables && (CONFIG_KEYS as readonly string[]).includes(key)) continue;
      try {
        const port = DOMAIN_PORTS[key]() as DomainPort<Identified>;
        const synced = await syncDomainList(
          port, rawSnap[key] as Identified[], patch[key] as Identified[],
        );
        if ((CONFIG_KEYS as readonly string[]).includes(key)) {
          (config as Record<string, unknown>)[key] = synced;
        } else {
          (rest as Record<string, unknown>)[key] = synced;
        }
      } catch (err) {
        toast(`Could not save ${key} to the backend: ${err instanceof Error ? err.message : String(err)}`, "bad");
        return;
      }
    }

    if (serverTimetables && touchesConfig && activeTimetable) {
      if (!(await remote.saveConfig(activeTimetable.id, config))) return;
      await commit({ ...rest, audit: log(action, detail) } as Partial<Snapshot>);
      return;
    }

    if (Object.keys(config).length > 0 || Object.keys(rest).length > 0) {
      if (touchesConfig && activeTimetable) {
        const base = rest.timetables ?? rawSnap.timetables;
        rest.timetables = base.map((t) =>
          t.id === activeTimetable.id
            ? { ...t, config: { ...t.config, ...config }, updatedAt: now() }
            : t);
      }
      await commit({ ...rest, audit: log(action, detail) } as Partial<Snapshot>);
    } else {
      toast("Saved", "ok");
    }
  }, [rawSnap, activeTimetable, commit, log, toast, serverTimetables, remote.saveConfig]);

  const saveEntity = useCallback(async <K extends keyof Snapshot>(
    key: K, value: Snapshot[K], action: string, detail: string,
  ) => {
    await savePatch({ [key]: value } as Partial<Snapshot>, action, detail);
  }, [savePatch]);

  const resetAll = useCallback(async () => {
    const s = await adapter.reset();
    setSnap(s);
    past.current = []; future.current = []; setHistoryTick((n) => n + 1);
    toast("Reset to the seeded semester", "ok");
  }, [toast]);

  return {
    ready, snap, maps, route, home, setRoute, goHome, allowedRoutes, thing, focus, openThing, closeThing, theme, setTheme: setThemePref, themePref: pref, setThemePref,
    sidebarMode, setSidebarMode, toggleSidebarWidth, toggleSidebarVisible,
    currentUser, effectiveUser, impersonating, studentView, viewAsStudent, stopViewingStudent, signIn, signInWithQr, confirmBirth, unlockOnPhone, signInWithFace, signOut,
    changePassword, passwordChosen, resetPassword, impersonate, stopImpersonating, permitted, serverKeys: keys,
    activeTimetable, visibleTimetables, editable, setupEditable, violations, violationsByCell,
    viewMode, setViewMode, focusSectionId, setFocusSectionId,
    focusTeacherId, setFocusTeacherId,
    selection, setSelection, overlays, setOverlays, highlight, setHighlight,
    zoom, setZoom, toasts, toast,
    updateCell, updateMany, clearCells,
    undo, redo, canUndo: past.current.length > 0, canRedo: future.current.length > 0, historyTick,
    newDraft, saveTimetableAs, renameTimetable, duplicateTimetable,
    finalizeTimetable, reopenAsDraft, importConfigFrom,
    publishTimetable, deleteTimetable, openTimetable, patchTimetable, generateTimetable, serverTimetables,
    askForVariations, applyChanges,
    saveEntity, savePatch, resetAll,
  };
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const value = useStoreValue();
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useStore() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useStore must be used inside <StoreProvider>");
  return v;
}

export type {
  BatchSubject, Cell, CellKey, Room, Rule, Section, Stream, Subject, Teacher,
  Timetable, TimetableConfig, User,
};
