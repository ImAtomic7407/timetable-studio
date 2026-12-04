/**
 * Every call to the backend goes through here, carrying the session of whoever
 * is signed in — no more, no less.
 *
 * There used to be a fallback that logged in as the dev whenever no token was
 * present. That made every role secretly the dev, so it is gone: with no valid
 * session a request fails, and the app sends the person back to sign in.
 */
import { API_URL } from "./backendConfig";
import { deviceId } from "../../native/device";
import { usesCopy } from "../../native/platform";
import { answerFromPack } from "../../native/pack";
import { ANSWER_MS, isAway, markAway } from "../../native/reach";

/** Survives a page reload so a shift isn't a sign-in every time the tab moves. */
const TOKEN_KEY = "cts.session";

let authToken: string | null = readStoredToken();

function readStoredToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null; // private mode, or storage blocked — memory-only session
  }
}

export function getToken(): string | null {
  return authToken;
}

const tokenWatchers = new Set<() => void>();
/** Called after every sign-in, sign-out or switch of account (the live socket restarts). */
export function onTokenChange(fn: () => void): () => void {
  tokenWatchers.add(fn);
  return () => tokenWatchers.delete(fn);
}

export function setToken(token: string | null): void {
  const changed = token !== authToken;
  authToken = token;
  if (changed) queueMicrotask(() => tokenWatchers.forEach((fn) => fn()));
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    // Storage unavailable; the token still works for this tab.
  }
}

/** Thrown when there is no usable session — the caller signs the person out. */
export class SessionExpiredError extends Error {
  constructor(message = "Your session has ended — sign in again") {
    super(message);
    this.name = "SessionExpiredError";
  }
}

/**
 * A backend that isn't running makes `fetch` throw a bare "Failed to fetch",
 * which reaches the sign-in panel as if the card were bad. Name the real
 * problem instead — it is nearly always a server that was never started.
 */
export class BackendUnreachableError extends Error {
  constructor() {
    // Plain words for everyone: the person only needs to know to try again. Only a developer's own dev server names the cause.
    super(import.meta.env.DEV && !usesCopy() ? `Can't reach the server at ${API_URL || window.location.origin}. Start the backend, then try again.` : "This can't be shown just now. Try again in a moment.");
    this.name = "BackendUnreachableError";
  }
}

async function send(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch {
    throw new BackendUnreachableError();
  }
}

/**
 * A refusal from the server, carrying its status and code so a caller can tell a
 * version clash (409 `version_conflict`) from any other failure without reading
 * the message.
 */
export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly code: string | null, readonly details: unknown) {
    super(message);
    this.name = "ApiError";
  }
}

type ErrorBody = { error?: { message?: unknown; code?: unknown; details?: unknown } };

async function readError(res: Response): Promise<ApiError> {
  let body: ErrorBody | null = null;
  try {
    body = (await res.json()) as ErrorBody;
  } catch {
    // Not JSON — fall through.
  }
  const message = typeof body?.error?.message === "string" ? body.error.message : res.statusText;
  const code = typeof body?.error?.code === "string" ? body.error.code : null;
  return new ApiError(message, res.status, code, body?.error?.details);
}

/** A read inside the phone app: it waits 6 s for an answer at most. */
async function sendTimed(url: string, init: RequestInit): Promise<Response> {
  const ctl = new AbortController();
  const stop = setTimeout(() => ctl.abort(), ANSWER_MS);
  try {
    return await fetch(url, { ...init, signal: ctl.signal });
  } finally {
    clearTimeout(stop);
  }
}

/** What the phone kept for this read, or the plain "can't reach" refusal when it kept nothing for it. */
async function fromPack<T>(path: string): Promise<T> {
  const kept = await answerFromPack(path);
  if (kept === undefined) throw new BackendUnreachableError();
  return kept as T;
}

/**
 * A read for the pack's own refresh: the session is attached but the "away" answer is never used,
 * so refreshing can never be answered by what it is refreshing.
 */
export async function apiRawGet(path: string, headers?: Record<string, string>): Promise<Response> {
  if (!authToken) throw new SessionExpiredError("Not signed in");
  const res = await send(`${API_URL}${path}`, { headers: { ...headers, Authorization: `Bearer ${authToken}` } });
  if (res.status === 401) {
    setToken(null);
    throw new SessionExpiredError((await readError(res)).message);
  }
  return res;
}

export async function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {
  if (!authToken) throw new SessionExpiredError("Not signed in");

  // In the phone app a read that gets no answer is answered from the pack (spec 7.3).
  const keepable = usesCopy() && (init?.method ?? "GET").toUpperCase() === "GET";
  if (keepable && isAway()) return fromPack<T>(path);

  const headers = new Headers(init?.headers);
  if (!headers.has("Content-Type") && init?.body) headers.set("Content-Type", "application/json");
  headers.set("Authorization", `Bearer ${authToken}`);

  let res: Response;
  if (keepable) {
    try {
      res = await sendTimed(`${API_URL}${path}`, { ...init, headers });
    } catch {
      markAway();
      return fromPack<T>(path);
    }
    if (res.status === 502 || res.status === 503 || res.status === 504) {
      markAway();
      return fromPack<T>(path);
    }
  } else {
    res = await send(`${API_URL}${path}`, { ...init, headers });
  }

  if (res.status === 401) {
    setToken(null);
    throw new SessionExpiredError((await readError(res)).message);
  }
  if (!res.ok) throw await readError(res);
  if (res.status === 204) return undefined as T;

  const text = await res.text();
  return text ? (JSON.parse(text) as T) : (undefined as T);
}

/** A file from the server (a download), with the session attached. */
export async function apiBlob(path: string): Promise<Blob> {
  if (!authToken) throw new SessionExpiredError("Not signed in");
  const headers = new Headers({ Authorization: `Bearer ${authToken}` });
  const res = await send(`${API_URL}${path}`, { headers });
  if (res.status === 401) {
    setToken(null);
    throw new SessionExpiredError((await readError(res)).message);
  }
  if (!res.ok) throw await readError(res);
  return res.blob();
}

/**
 * A server-sent event stream with the session attached — `EventSource` can't
 * send a token, so this reads the stream through fetch. Calls `onEvent` for each
 * event and resolves when the server ends the stream; rejects on a refusal or a
 * dropped connection (the caller decides whether to reconnect).
 */
export async function apiStream(
  path: string,
  onEvent: (event: string, data: string) => void,
  signal: AbortSignal,
): Promise<void> {
  if (!authToken) throw new SessionExpiredError("Not signed in");
  const res = await send(`${API_URL}${path}`, { headers: { Authorization: `Bearer ${authToken}` }, signal });
  if (res.status === 401) {
    setToken(null);
    throw new SessionExpiredError((await readError(res)).message);
  }
  if (!res.ok || !res.body) throw await readError(res);

  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    buffer += value;
    let end: number;
    while ((end = buffer.indexOf("\n\n")) >= 0) {
      const frame = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      let event = "message";
      const data: string[] = [];
      for (const line of frame.split("\n")) {
        if (line.startsWith("event: ")) event = line.slice(7);
        else if (line.startsWith("data: ")) data.push(line.slice(6));
      }
      if (data.length) onEvent(event, data.join("\n"));
    }
  }
}

/** A public read (no session yet), e.g. whether face sign-in is on. */
export async function apiPublicGet<T>(path: string): Promise<T> {
  const res = await send(`${API_URL}${path}`, { method: "GET" });
  if (!res.ok) throw await readError(res);
  return (await res.json()) as T;
}

/** The public endpoints: no session yet, so they skip the token entirely. */
export async function apiPublic<T>(path: string, body: unknown): Promise<T> {
  // Sign-in steps carry this phone's own name, so the server can tell a new phone from one it knows.
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (path.startsWith("/api/auth/")) headers["X-Device-Id"] = deviceId();
  const res = await send(`${API_URL}${path}`, { method: "POST", headers, body: JSON.stringify(body) });
  if (!res.ok) throw await readError(res);
  return (await res.json()) as T;
}
