import "./drive.css";
import { MAX_FILES_PER_POST } from "@core";
import { channelName, idFromHash } from "./channel";
import { pickedToFile, PICKER_MIME_TYPES, type Fetched } from "./fetchFiles";
import { loadGoogle, pick, signIn, type DriveSettings } from "./google";
import { findPostTab, sendFiles, type Port } from "./link";

/**
 * The Google Drive tab (/drive.html), opened by a post's "Google Drive" button.
 * Signs in to Google here, lets the teacher pick files, fetches them here and
 * hands only the files to the post tab. The Google token lives in google.ts's
 * memory for as long as this tab is open; nothing is stored anywhere.
 * Design: docs/superpowers/specs/2026-11-25-drive-upload-design.md.
 */

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const say = $<HTMLParagraphElement>("say");
const go = $<HTMLButtonElement>("go");
const close = $<HTMLButtonElement>("close");
const list = $<HTMLUListElement>("list");

// Same look as the device: this tab has no sign-in to read the account's choice from.
const dark = window.matchMedia("(prefers-color-scheme: dark)");
const paint = () => {
  const t = dark.matches ? "dark" : "light";
  document.documentElement.dataset.theme = t;
  document.documentElement.style.colorScheme = t;
};
paint();
dark.addEventListener("change", paint);

const tell = (words: string, tone: "plain" | "bad" | "ok" = "plain") => {
  say.textContent = words;
  say.dataset.tone = tone;
};
const stop = (words: string) => {
  tell(words, "bad");
  go.hidden = true;
  close.hidden = false;
};

close.addEventListener("click", () => window.close());

function row(name: string, words: string, tone: "wait" | "ok" | "bad"): HTMLLIElement {
  const li = document.createElement("li");
  li.dataset.tone = tone;
  const n = document.createElement("span");
  n.className = "drive-name";
  n.textContent = name;
  const w = document.createElement("span");
  w.className = "drive-state";
  w.textContent = words;
  li.append(n, w);
  list.append(li);
  return li;
}
const settle = (li: HTMLLIElement, out: Fetched) => {
  li.dataset.tone = "file" in out ? "ok" : "bad";
  (li.querySelector(".drive-state") as HTMLElement).textContent = "file" in out ? "Ready" : out.refusal;
};

async function settings(): Promise<DriveSettings | null> {
  try {
    const r = await fetch("/api/drive/config", { credentials: "omit", cache: "no-store" });
    const c = (await r.json()) as { enabled?: boolean } & Partial<DriveSettings>;
    return c.enabled && c.clientId && c.apiKey && c.appId ? { clientId: c.clientId, apiKey: c.apiKey, appId: c.appId } : null;
  } catch {
    return null;
  }
}

async function start() {
  const id = idFromHash(window.location.hash);
  // The id is not kept in the address bar or the tab's history.
  history.replaceState(null, "", window.location.pathname);
  if (!id) return stop("Open this from a post's Google Drive button.");
  const channel = new BroadcastChannel(channelName(id));
  const port = channel as unknown as Port;
  window.addEventListener("pagehide", () => channel.close());

  tell("Getting ready…");
  if (!(await findPostTab(port))) return stop("The post page was closed. Open it again and choose Google Drive.");
  const s = await settings();
  if (!s) return stop("Google Drive isn't switched on for this college yet. Choose files from the computer instead.");
  try {
    await loadGoogle();
  } catch (e) {
    return stop((e as Error).message);
  }

  tell("Sign in to Google and pick up to 10 files. Google Docs, Sheets and Slides come as PDF.");
  go.disabled = false;
  go.addEventListener("click", () => {
    go.disabled = true;
    // Straight from the click, so the browser lets Google's sign-in window open.
    signIn(s)
      .then((token) => pick(s, token, PICKER_MIME_TYPES, MAX_FILES_PER_POST).then((docs) => ({ token, docs })))
      .then(async ({ token, docs }) => {
        if (!docs.length) {
          tell("No files chosen.");
          return;
        }
        list.replaceChildren();
        tell(`Getting ${docs.length === 1 ? "the file" : `${docs.length} files`} from Google Drive…`);
        const ready: File[] = [];
        for (const d of docs) {
          const li = row(d.name, "Getting…", "wait");
          const out = await pickedToFile(d, token);
          settle(li, out);
          if ("file" in out) ready.push(out.file);
        }
        if (!ready.length) {
          tell("None of these can be added. Choose other files.", "bad");
          return;
        }
        if (!(await sendFiles(port, ready))) {
          stop((await findPostTab(port)) ? "The post did not take the files. Try again." : "The post page was closed. Open it again and choose Google Drive.");
          return;
        }
        const n = ready.length === 1 ? "The file is" : `${ready.length} files are`;
        if (ready.length === docs.length) {
          tell(`Sent to your post. ${n} in the list there.`, "ok");
          close.hidden = false;
          setTimeout(() => window.close(), 1200);
        } else {
          tell(`${n} sent to your post. The ones marked here could not be added.`, "ok");
          close.hidden = false;
        }
      })
      .catch((e: Error) => tell(e.message, "bad"))
      .finally(() => {
        go.disabled = false;
        go.textContent = "Choose more files";
      });
  });
}

void start();
