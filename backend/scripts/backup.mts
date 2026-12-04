/**
 * Back up and restore the whole system: database + uploaded material files.
 * See src/ops/backup.ts for what goes in and what is left out (the QR and face keys).
 *
 *   npm run db:backup                         one backup into BACKUP_DIR (default ~/.timetable-studio/backups), keep 14
 *   npm run db:backup -- --keep 30            keep the newest 30
 *   npm run db:backup -- verify [folder]      check a backup's files against its manifest (default: newest)
 *   npm run db:backup -- restore <folder>     restore into an EMPTY database (DATABASE_URL) and MATERIAL_DIR
 *   npm run db:backup -- restore <folder> --replace    overwrite whatever is there
 *
 * Reads backend/.env like the server. Run nightly from cron / launchd, e.g.
 *   15 2 * * *  cd /path/to/backend && npm run db:backup >> logs/backup.log 2>&1
 * and copy BACKUP_DIR off the machine (a backup on the same disk dies with it).
 */
try { process.loadEnvFile(); } catch { /* rely on exported variables */ }

const { backup, latestBackup, restore, verifyBackup, defaultBackupDir, materialDir } = await import("../src/ops/backup.js");

const argv = process.argv.slice(2);
const flag = (name: string) => argv.includes(`--${name}`);
const value = (name: string) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : undefined; };
const positional = argv.filter((a, i) => !a.startsWith("--") && !(i > 0 && argv[i - 1] === "--keep"));
const url = process.env.DATABASE_URL;
if (!url) { console.error("DATABASE_URL is not set (backend/.env)."); process.exit(1); }

/** The address without its password, for messages. */
const where = (u: string) => { const x = new URL(u); return `${x.hostname}:${x.port}${x.pathname}`; };

try {
  const cmd = positional[0] ?? "backup";
  if (cmd === "backup") {
    const keep = value("keep") ? Number(value("keep")) : 14;
    const r = await backup({ url, keep });
    const rows = Object.values(r.manifest.tables).reduce((a, b) => a + b, 0);
    console.log(`Backed up ${where(url)}: ${Object.keys(r.manifest.tables).length} tables, ${rows} rows, ${Object.keys(r.manifest.files).length - 1} material files`);
    console.log(`  -> ${r.folder}`);
    if (r.removed.length) console.log(`  removed older: ${r.removed.join(", ")}`);
    console.log("  Not included: the QR and face key files. Keep a copy of them somewhere else.");
  } else if (cmd === "verify") {
    const folder = positional[1] ?? (await latestBackup());
    if (!folder) throw new Error(`No backup found in ${defaultBackupDir()}.`);
    const problems = await verifyBackup(folder);
    if (problems.length) { console.error(`${folder} FAILED:\n  ${problems.join("\n  ")}`); process.exit(2); }
    console.log(`${folder}: every file matches its manifest.`);
  } else if (cmd === "restore") {
    const folder = positional[1];
    if (!folder) throw new Error("Say which backup folder to restore: npm run db:backup -- restore <folder>");
    console.log(`Restoring ${folder}\n  into database ${where(url)}\n  and materials folder ${materialDir()}${flag("replace") ? "  (REPLACING what is there)" : ""}`);
    const r = await restore({ folder, url, replace: flag("replace") });
    console.log(`Restored ${r.tables} tables, ${r.rows} rows, ${r.materials} material files. Row counts match the backup.`);
    console.log("Put back the QR and face key files too, or cards and faces will stop working.");
  } else {
    throw new Error(`Unknown command "${cmd}". Use backup, verify or restore.`);
  }
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}
