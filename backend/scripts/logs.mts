/**
 * Read the system log from the terminal (backend/LOGGING.md).
 *
 *   npm run logs                          today, info and above, one line each
 *   npm run logs -- --level debug         everything, including each function and database call
 *   npm run logs -- --req 3f9a1c2b7d01    one request as a tree: request → functions → database
 *   npm run logs -- --problems            what went wrong: errors, refusals, slow requests, server restarts
 *   npm run logs -- --user sara          one person's requests
 *   npm run logs -- --grep Timetable      entries whose text mentions something
 *   npm run logs -- --day 2026-09-17      another day
 *   npm run logs -- --follow              keep printing as new lines arrive
 *   npm run logs -- --json                raw lines (pipe to jq)
 *
 * Reads the files only — the server need not be running.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

type Entry = {
  seq: number; t: string; lvl: string; ev: string; msg: string; boot: string;
  req?: string; span?: string; parent?: string; user?: string; actor?: string;
  area?: string; fn?: string; model?: string; op?: string; ms?: number; status?: number;
  data?: unknown; err?: { name: string; message: string; stack?: string };
};

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = process.env.LOG_DIR ? path.resolve(process.env.LOG_DIR) : path.resolve(here, "../logs");

const argv = process.argv.slice(2);
const flag = (name: string) => argv.includes(`--${name}`);
const opt = (name: string) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};

const RANK: Record<string, number> = { debug: 10, info: 20, warn: 30, error: 40 };
const COLOUR: Record<string, string> = { debug: "\x1b[90m", info: "\x1b[36m", warn: "\x1b[33m", error: "\x1b[31m" };
const tty = process.stdout.isTTY;
const c = (lvl: string, s: string) => (tty ? `${COLOUR[lvl] ?? ""}${s}\x1b[0m` : s);
/** Files keep UTC; show the local clock. */
const clock = (iso: string) => {
  const d = new Date(iso);
  return `${d.toTimeString().slice(0, 8)}.${String(d.getMilliseconds()).padStart(3, "0")}`;
};

const day = opt("day") ?? new Date().toISOString().slice(0, 10);
const file = path.join(dir, `${day}.jsonl`);

function read(f: string): Entry[] {
  if (!fs.existsSync(f)) return [];
  return fs.readFileSync(f, "utf8").split("\n").flatMap((l) => {
    if (!l) return [];
    try { return [JSON.parse(l) as Entry]; } catch { return []; }
  });
}

function line(e: Entry, indent = "") {
  const who = e.user ? ` ${e.user}${e.actor ? ` (by ${e.actor})` : ""}` : "";
  const req = e.req ? ` [${e.req}]` : "";
  return `${indent}${c(e.lvl, `${clock(e.t)} ${e.lvl.toUpperCase().padEnd(5)}`)}${req}${who} ${e.msg}`;
}

function print(e: Entry, indent = "") {
  if (flag("json")) return console.log(JSON.stringify(e));
  console.log(line(e, indent));
  if (e.err && RANK[e.lvl] >= RANK.error) console.log(`${indent}    ${e.err.name}: ${e.err.message}`);
}

/** One request as a tree: each span's lines under the span that started it. */
function tree(id: string) {
  const all = [...read(path.join(dir, `${new Date(Date.parse(day) - 86_400_000).toISOString().slice(0, 10)}.jsonl`)), ...read(file)]
    .filter((e) => e.req === id);
  if (!all.length) return console.log(`No entries for request ${id} on ${day} or the day before.`);
  if (flag("json")) return all.forEach((e) => console.log(JSON.stringify(e)));
  // The request's own lines at the left; each step one level under whatever started it.
  const depthOf = new Map<string, number>();
  for (const e of all) {
    const d = e.parent ? (depthOf.get(e.parent) ?? 1) + 1 : e.span ? 1 : 0;
    if (e.span && !depthOf.has(e.span)) depthOf.set(e.span, d);
    const detail = e.ev === "db" || e.ev === "fn.call" || e.ev === "fn.fail" ? `  ${JSON.stringify(e.data ?? e.err?.message ?? "")}` : "";
    console.log(line(e, "  ".repeat(d)) + (detail.length > 2 ? c("debug", detail.slice(0, 400)) : ""));
  }
}

/** What went wrong today, grouped, so a problem that happened 200 times reads as one line. */
function problems(entries: Entry[]) {
  const boots = entries.filter((e) => e.ev === "app.start" || e.ev === "app.stop" || e.ev === "app.crash" || e.ev === "app.start_failed");
  const groups = new Map<string, { n: number; lvl: string; last: Entry }>();
  for (const e of entries) {
    if (RANK[e.lvl] < RANK.warn || e.ev === "http.out") continue;
    const key = `${e.lvl} ${e.ev} ${e.area ?? e.model ?? ""}.${e.fn ?? e.op ?? ""} ${(e.err?.message ?? e.msg).replace(/[0-9a-f]{8,}|\d+(\.\d+)? ?(ms|s)\b|\d+/g, "#")}`;
    const g = groups.get(key) ?? { n: 0, lvl: e.lvl, last: e };
    g.n += 1;
    g.last = e;
    groups.set(key, g);
  }
  const statuses = new Map<string, number>();
  for (const e of entries.filter((x) => x.ev === "http.out" && (x.status ?? 0) >= 400)) {
    const k = `${e.status} ${e.msg.replace(/ in [\d.]+ ms$/, "").replace(/\/[0-9a-z]{20,}/g, "/:id")}`;
    statuses.set(k, (statuses.get(k) ?? 0) + 1);
  }
  const slow = entries.filter((e) => e.ev === "http.out" && (e.ms ?? 0) > 2000).sort((a, b) => (b.ms ?? 0) - (a.ms ?? 0)).slice(0, 10);

  console.log(`\n${day}: ${entries.length} entries, ${new Set(entries.map((e) => e.req).filter(Boolean)).size} requests\n`);
  console.log("Server starts, stops and crashes:");
  boots.forEach((e) => print(e, "  "));
  if (!boots.length) console.log("  none");
  console.log("\nErrors and warnings (grouped):");
  [...groups.values()].sort((a, b) => RANK[b.lvl] - RANK[a.lvl] || b.n - a.n)
    .forEach((g) => console.log(`  ${String(g.n).padStart(4)}×  ${line(g.last)}`));
  if (!groups.size) console.log("  none");
  console.log("\nRefused or failed requests:");
  [...statuses].sort((a, b) => b[1] - a[1]).forEach(([k, n]) => console.log(`  ${String(n).padStart(4)}×  ${k}`));
  if (!statuses.size) console.log("  none");
  console.log("\nSlow requests (over 2 s):");
  slow.forEach((e) => print(e, "  "));
  if (!slow.length) console.log("  none");
  console.log("\nSee one request in full: npm run logs -- --req <id>");
}

function select(entries: Entry[]) {
  const min = RANK[opt("level") ?? "info"] ?? RANK.info;
  const user = opt("user");
  const grep = opt("grep")?.toLowerCase();
  return entries.filter((e) =>
    RANK[e.lvl] >= min &&
    (!user || e.user === user || e.actor === user) &&
    (!grep || JSON.stringify(e).toLowerCase().includes(grep)));
}

if (!fs.existsSync(dir)) {
  console.log(`No log folder yet at ${dir}. It appears once the backend has run.`);
} else if (opt("req")) {
  tree(opt("req")!);
} else if (flag("problems")) {
  problems(read(file));
} else {
  select(read(file)).forEach((e) => print(e));
  if (flag("follow")) {
    let size = fs.existsSync(file) ? fs.statSync(file).size : 0;
    let carry = "";
    setInterval(() => {
      if (!fs.existsSync(file)) return;
      const now = fs.statSync(file).size;
      if (now <= size) return;
      const fd = fs.openSync(file, "r");
      const buf = Buffer.alloc(now - size);
      fs.readSync(fd, buf, 0, buf.length, size);
      fs.closeSync(fd);
      size = now;
      const text = carry + buf.toString("utf8");
      const lines = text.split("\n");
      carry = lines.pop() ?? "";
      select(lines.flatMap((l) => { try { return [JSON.parse(l) as Entry]; } catch { return []; } })).forEach((e) => print(e));
    }, 500);
  }
}
