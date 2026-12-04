import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/**
 * The system log: one line of JSON per thing that happened in the backend.
 *
 * Written for two readers at once. `msg` is a sentence a person can scan; every
 * other field is structured so a program (or an agent) can filter, join and
 * rebuild what happened. Three ids tie the lines together:
 *
 *   req    — one API request, from arrival to reply. Every line it caused carries it.
 *   span   — one step inside that request: a service function or a database call.
 *   parent — the span that started this one, so a request unfolds into a tree:
 *            request → service function → database reads and writes.
 *
 * Lines go to three places: a daily file (`logs/YYYY-MM-DD.jsonl`, the record),
 * an in-memory ring (the recent past, for the dev's Logs page), and live
 * subscribers (that page's stream). Secrets never reach any of them — see
 * `shape()`. Field reference: backend/LOGGING.md.
 */

export type Level = "debug" | "info" | "warn" | "error";

export type LogEntry = {
  seq: number;
  t: string;
  lvl: Level;
  ev: string;
  msg: string;
  boot: string;
  req?: string;
  span?: string;
  parent?: string;
  user?: string;
  uid?: string;
  role?: string;
  actor?: string;
  area?: string;
  fn?: string;
  model?: string;
  op?: string;
  ms?: number;
  status?: number;
  data?: unknown;
  err?: LoggedError;
};

export type LoggedError = { name: string; message: string; code?: string; status?: number; stack?: string };

/** Who and what a request is. Shared by every span of the request, so it can
 * be filled in as the request learns more (the user is known only after sign-in). */
export type RequestInfo = {
  req: string;
  method?: string;
  path?: string;
  user?: string;
  uid?: string;
  role?: string;
  actor?: string;
  /** The Logs page's own requests: kept out of the log so watching it doesn't feed it. */
  quiet?: boolean;
};

type Scope = { request?: RequestInfo; span?: string };

const LEVELS: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };

export const BOOT_ID = randomBytes(3).toString("hex");
const als = new AsyncLocalStorage<Scope>();
let seq = 0;

export const newId = (bytes = 5) => randomBytes(bytes).toString("hex");

// ---------------------------------------------------------------- context

export function currentScope(): Scope {
  return als.getStore() ?? {};
}

/** Run `fn` as a fresh request. Everything it logs, however deep, carries `info.req`. */
export function runRequest<T>(info: RequestInfo, fn: () => T): T {
  return als.run({ request: info }, fn);
}

/** Run `fn` as a child step of whatever is running now. */
export function runSpan<T>(span: string, fn: () => T): T {
  return als.run({ request: currentScope().request, span }, fn);
}

/** Name the person behind the current request, once sign-in has resolved them. */
export function setRequestUser(u: { id: string; username: string; role?: string | null }, actor?: string | null) {
  const req = currentScope().request;
  if (!req) return;
  req.uid = u.id;
  req.user = u.username;
  if (u.role) req.role = u.role;
  if (actor) req.actor = actor;
}

// ---------------------------------------------------------------- redaction and size

/**
 * Keys whose values are never written anywhere: passwords, session tokens, card
 * secrets and every stored hash of one. Matched anywhere in the key, any case.
 */
const SECRET_KEY = /pass(word)?|token|secret|hash|authorization|cookie|payload|cardcode|publickey|signature|nonce|mark-?key|^templates$/i;
/**
 * Personal details, hidden the same way: a student's or teacher's phone numbers,
 * email, address and blood group, parents' names, a photo, a leave reason or any note, a file's caption, a message's text,
 * the answers to the college's own student fields, the before and after copies kept by the change
 * history, and a search typed in (it may be a phone number). The log is for finding faults, not for
 * reading people.
 */
const PERSONAL_KEY = /date-?of-?birth|birth-?date|phone|e-?mail|^address$|bloodgroup|fathername|mothername|^photo$|^bytes$|reason|note$|caption|^body$|^text$|^fields$|^values$|^q$|^search$|^before$|^after$/i;
const isHidden = (key: string) => SECRET_KEY.test(key) || PERSONAL_KEY.test(key);
export const HIDDEN = "[hidden]";

const MAX_STRING = 400;
const MAX_ARRAY = 12;
const MAX_KEYS = 40;
const MAX_DEPTH = 5;
const MAX_LINE = 24_000;

function isDbClient(v: object): boolean {
  return typeof (v as { $transaction?: unknown }).$transaction === "function";
}

/**
 * A safe, bounded copy of any value for the log: secrets hidden, long strings
 * and big lists cut down (saying how much was cut), cycles and class instances
 * named rather than walked. Never throws.
 */
export function shape(value: unknown, depth = 0, seen = new WeakSet<object>()): unknown {
  if (value === null || value === undefined) return value;
  switch (typeof value) {
    case "string":
      return value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}…(+${value.length - MAX_STRING} chars)` : value;
    case "number":
    case "boolean":
      return value;
    case "bigint":
      return value.toString();
    case "function":
      return `<fn ${value.name || "anonymous"}>`;
    case "symbol":
      return value.toString();
  }
  const obj = value as object;
  if (obj instanceof Date) return Number.isNaN(obj.getTime()) ? "Invalid Date" : obj.toISOString();
  if (obj instanceof Error) return describeError(obj, false);
  if (Buffer.isBuffer(obj)) return `<${obj.length} bytes>`;
  if (obj instanceof Set) return shape([...obj], depth, seen);
  if (obj instanceof Map) return shape(Object.fromEntries(obj), depth, seen);
  if (isDbClient(obj)) return "<db>";
  if (seen.has(obj)) return "<circular>";
  if (depth >= MAX_DEPTH) return Array.isArray(obj) ? `[… ${obj.length} items]` : "{…}";
  seen.add(obj);

  if (Array.isArray(obj)) {
    const head = obj.slice(0, MAX_ARRAY).map((v) => shape(v, depth + 1, seen));
    if (obj.length > MAX_ARRAY) head.push(`… ${obj.length - MAX_ARRAY} more (${obj.length} in all)`);
    return head;
  }
  const proto = Object.getPrototypeOf(obj);
  if (proto !== Object.prototype && proto !== null && !("toJSON" in obj)) {
    const name = (proto?.constructor as { name?: string } | undefined)?.name;
    if (name && name !== "Object" && name !== "Decimal") return `<${name}>`;
  }
  if ("toJSON" in obj && typeof (obj as { toJSON: unknown }).toJSON === "function") {
    try {
      return shape((obj as { toJSON: () => unknown }).toJSON(), depth, seen);
    } catch {
      return "<unserialisable>";
    }
  }
  const out: Record<string, unknown> = {};
  const keys = Object.keys(obj);
  for (const key of keys.slice(0, MAX_KEYS)) {
    const v = (obj as Record<string, unknown>)[key];
    out[key] = isHidden(key) && v !== null && v !== undefined && typeof v !== "boolean" ? HIDDEN : shape(v, depth + 1, seen);
  }
  if (keys.length > MAX_KEYS) out["…"] = `${keys.length - MAX_KEYS} more keys`;
  return out;
}

export function describeError(e: unknown, withStack = true): LoggedError {
  if (!(e instanceof Error)) return { name: "NonError", message: String(shape(e)) };
  const extra = e as Error & { code?: unknown; status?: unknown };
  return {
    name: e.name,
    message: e.message,
    ...(typeof extra.code === "string" ? { code: extra.code } : {}),
    ...(typeof extra.status === "number" ? { status: extra.status } : {}),
    ...(withStack && e.stack ? { stack: e.stack.split("\n").slice(0, 12).join("\n") } : {}),
  };
}

// ---------------------------------------------------------------- sinks

const RING_SIZE = Number(process.env.LOG_RING_SIZE) || 5000;
const ring: LogEntry[] = [];
const listeners = new Set<(e: LogEntry) => void>();

const inTests = Boolean(process.env.VITEST);
/** Where the daily files go. Off in tests unless LOG_DIR is set explicitly. */
export const LOG_DIR: string | null = process.env.LOG_DIR
  ? path.resolve(process.env.LOG_DIR)
  : inTests ? null : path.resolve(__dirname, "../../logs");
const KEEP_DAYS = Number(process.env.LOG_KEEP_DAYS) || 30;
const CONSOLE_LEVEL: Level | "off" = (process.env.LOG_CONSOLE as Level | "off" | undefined) ?? (inTests ? "off" : "info");

let pending: string[] = [];
let pendingDay = "";
let flushTimer: NodeJS.Timeout | null = null;
let fileBroken = false;

const dayOf = (iso: string) => iso.slice(0, 10);
export const fileFor = (day: string) => (LOG_DIR ? path.join(LOG_DIR, `${day}.jsonl`) : null);

function queueLine(entry: LogEntry) {
  if (!LOG_DIR || fileBroken) return;
  const day = dayOf(entry.t);
  if (pendingDay && day !== pendingDay) flushSync(); // never write yesterday's lines into today's file
  pendingDay = day;
  pending.push(JSON.stringify(entry));
  if (!flushTimer) {
    flushTimer = setTimeout(flush, 150);
    flushTimer.unref();
  }
}

function takePending(): { file: string; text: string } | null {
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = null;
  const file = fileFor(pendingDay);
  if (!pending.length || !file) return null;
  const text = pending.join("\n") + "\n";
  pending = [];
  return { file, text };
}

function reportFileFailure(err: unknown) {
  // The file is the record; losing it silently is exactly what this log exists to
  // prevent. Say so on stderr and in the live log, then stop retrying every line.
  fileBroken = true;
  // eslint-disable-next-line no-console
  console.error(`[log] cannot write to ${LOG_DIR}: ${err instanceof Error ? err.message : err}`);
  emit({ lvl: "error", ev: "log.file_failed", msg: `The log file could not be written (${LOG_DIR}); only the live view has entries now`, err: describeError(err) });
}

function flush() {
  const job = takePending();
  if (!job) return;
  fs.appendFile(job.file, job.text, (err) => { if (err) reportFileFailure(err); });
}

/** Write everything queued, now. Used on shutdown and on a crash. */
export function flushSync() {
  const job = takePending();
  if (!job) return;
  try {
    fs.appendFileSync(job.file, job.text);
  } catch (err) {
    reportFileFailure(err);
  }
}

function prepareDir() {
  if (!LOG_DIR) return;
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true });
    const cutoff = Date.now() - KEEP_DAYS * 86_400_000;
    for (const name of fs.readdirSync(LOG_DIR)) {
      const m = /^(\d{4}-\d{2}-\d{2})\.jsonl$/.exec(name);
      if (m && Date.parse(m[1]) < cutoff) fs.unlinkSync(path.join(LOG_DIR, name));
    }
  } catch (err) {
    reportFileFailure(err);
  }
}
prepareDir();
process.on("exit", flushSync);

const COLOURS: Record<Level, string> = { debug: "\x1b[90m", info: "\x1b[36m", warn: "\x1b[33m", error: "\x1b[31m" };

function toConsole(e: LogEntry) {
  if (CONSOLE_LEVEL === "off" || LEVELS[e.lvl] < LEVELS[CONSOLE_LEVEL]) return;
  const who = e.user ? ` ${e.user}` : "";
  const req = e.req ? ` [${e.req}]` : "";
  // The file keeps UTC; the terminal shows the clock on the wall.
  const d = new Date(e.t);
  const clock = `${d.toTimeString().slice(0, 8)}.${String(d.getMilliseconds()).padStart(3, "0")}`;
  const line = `${COLOURS[e.lvl]}${clock} ${e.lvl.toUpperCase().padEnd(5)}\x1b[0m${req}${who} ${e.msg}`;
  // eslint-disable-next-line no-console
  (e.lvl === "error" ? console.error : console.log)(e.err?.stack && e.lvl === "error" ? `${line}\n${e.err.stack}` : line);
}

// ---------------------------------------------------------------- the one writer

export type EntryInput = Omit<LogEntry, "seq" | "t" | "boot" | "req" | "user" | "uid" | "role" | "actor"> & {
  /** Force a parent other than the current span (rarely needed). */
  parent?: string;
};

/**
 * Record one entry. Request, user and parent span come from the async context,
 * so callers only say what happened. Never throws — logging must not be the
 * thing that breaks a request.
 */
export function emit(input: EntryInput): LogEntry | null {
  try {
    const scope = currentScope();
    const r = scope.request;
    if (r?.quiet && LEVELS[input.lvl] < LEVELS.warn) return null;
    const entry: LogEntry = {
      seq: ++seq,
      t: new Date().toISOString(),
      lvl: input.lvl,
      ev: input.ev,
      msg: input.msg,
      boot: BOOT_ID,
      ...(r ? { req: r.req } : {}),
      ...(r?.user ? { user: r.user, uid: r.uid } : {}),
      ...(r?.role ? { role: r.role } : {}),
      ...(r?.actor ? { actor: r.actor } : {}),
      ...(input.span ? { span: input.span } : {}),
      ...((input.parent ?? scope.span) ? { parent: input.parent ?? scope.span } : {}),
      ...(input.area ? { area: input.area } : {}),
      ...(input.fn ? { fn: input.fn } : {}),
      ...(input.model ? { model: input.model } : {}),
      ...(input.op ? { op: input.op } : {}),
      ...(input.ms !== undefined ? { ms: input.ms } : {}),
      ...(input.status !== undefined ? { status: input.status } : {}),
      ...(input.data !== undefined ? { data: input.data } : {}),
      ...(input.err ? { err: input.err } : {}),
    };
    if (entry.data !== undefined && JSON.stringify(entry.data).length > MAX_LINE) {
      entry.data = { cut: `data over ${MAX_LINE} characters was cut`, preview: JSON.stringify(entry.data).slice(0, 2000) };
    }
    ring.push(entry);
    if (ring.length > RING_SIZE) ring.splice(0, ring.length - RING_SIZE);
    queueLine(entry);
    toConsole(entry);
    for (const fn of listeners) {
      try { fn(entry); } catch { /* a broken viewer must not break the log */ }
    }
    return entry;
  } catch {
    return null;
  }
}

export const log = {
  debug: (ev: string, msg: string, data?: unknown) => emit({ lvl: "debug", ev, msg, data: shape(data) }),
  info: (ev: string, msg: string, data?: unknown) => emit({ lvl: "info", ev, msg, data: shape(data) }),
  warn: (ev: string, msg: string, data?: unknown) => emit({ lvl: "warn", ev, msg, data: shape(data) }),
  error: (ev: string, msg: string, err?: unknown, data?: unknown) =>
    emit({ lvl: "error", ev, msg, data: shape(data), ...(err !== undefined ? { err: describeError(err) } : {}) }),
};

// ---------------------------------------------------------------- readers

/** Recent entries after `afterSeq` (this process only), oldest first. */
export function recent(afterSeq = 0, limit = RING_SIZE): LogEntry[] {
  const from = ring.findIndex((e) => e.seq > afterSeq);
  if (from < 0) return [];
  const slice = ring.slice(from);
  return slice.length > limit ? slice.slice(slice.length - limit) : slice;
}

export function subscribe(fn: (e: LogEntry) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Every line of one day's file (for history and trace lookups). */
export function readDay(day: string): LogEntry[] {
  const file = /^\d{4}-\d{2}-\d{2}$/.test(day) ? fileFor(day) : null;
  if (!file || !fs.existsSync(file)) return [];
  flushSync();
  const out: LogEntry[] = [];
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    if (!line) continue;
    try { out.push(JSON.parse(line) as LogEntry); } catch { /* a torn last line after a crash */ }
  }
  return out;
}

/** For tests: forget the ring. */
export function resetLogForTests() {
  ring.length = 0;
}
