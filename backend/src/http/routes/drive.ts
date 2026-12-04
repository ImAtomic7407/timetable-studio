import { Router } from "express";
import { parseEnv } from "node:util";

/**
 * Mounted at /api/drive, before `authenticate`: the Drive tab holds no
 * session, and these three values are public by Google's design (every page
 * using the picker carries them). The client secret is never read or sent;
 * a value not shaped like Google's (say, a pasted secret or a file path)
 * leaves Drive off rather than going out.
 *
 * The teacher's Google token never comes here: the Drive tab gets it from
 * Google, keeps it in memory, and fetches the files itself.
 */
export const driveRouter = Router();

const CLIENT_ID = /^\d{6,30}-[a-z0-9]{10,64}\.apps\.googleusercontent\.com$/;
const API_KEY = /^AIza[\w-]{30,60}$/;
const APP_ID = /^\d{6,30}$/;

export type DriveConfig = { enabled: false } | { enabled: true; clientId: string; apiKey: string; appId: string };

/** Read from the settings on each request (set them in backend/.env, then restart). */
export function driveConfig(env: NodeJS.ProcessEnv = process.env): DriveConfig {
  const clientId = env.GOOGLE_DRIVE_CLIENT_ID?.trim() ?? "";
  const apiKey = env.GOOGLE_DRIVE_API_KEY?.trim() ?? "";
  const appId = env.GOOGLE_DRIVE_APP_ID?.trim() ?? "";
  if (!CLIENT_ID.test(clientId) || !API_KEY.test(apiKey) || !APP_ID.test(appId)) return { enabled: false };
  return { enabled: true, clientId, apiKey, appId };
}

const DRIVE_KEYS = ["GOOGLE_DRIVE_CLIENT_ID", "GOOGLE_DRIVE_API_KEY", "GOOGLE_DRIVE_APP_ID"] as const;

/**
 * The launcher (`scripts/dev-local.mts`) reads only these three from
 * backend/.env, so that file's database address, port or anything else can
 * never steer the local server.
 */
export function driveSettingsFrom(text: string): Partial<Record<(typeof DRIVE_KEYS)[number], string>> {
  const all = parseEnv(text);
  const out: Partial<Record<(typeof DRIVE_KEYS)[number], string>> = {};
  for (const k of DRIVE_KEYS) if (all[k]) out[k] = all[k];
  return out;
}

driveRouter.get("/config", (_req, res) => {
  res.set("Cache-Control", "no-store");
  res.json(driveConfig());
});
