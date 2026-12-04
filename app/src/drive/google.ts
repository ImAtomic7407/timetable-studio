import type { PickedDoc } from "./fetchFiles";

/**
 * Google's sign-in (Identity Services token client) and file picker, loaded
 * only in the Drive tab. The token is kept in this module's memory and nowhere
 * else; closing the tab forgets it. Scope `drive.file`: the app reaches only
 * the files the teacher picks, never the rest of their Drive.
 */

export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";

export type DriveSettings = { clientId: string; apiKey: string; appId: string };

type TokenReply = { access_token?: string; expires_in?: number | string; error?: string };
type TokenClient = { requestAccessToken(o?: { prompt?: string }): void };
type PickerDoc = { id: string; name: string; mimeType: string; sizeBytes?: number | string };
type PickerData = { action: string; docs?: PickerDoc[] };

type GoogleNs = {
  accounts: {
    oauth2: {
      initTokenClient(o: {
        client_id: string;
        scope: string;
        prompt?: string;
        callback(r: TokenReply): void;
        error_callback?(e: { type?: string }): void;
      }): TokenClient;
    };
  };
  picker: {
    Action: { PICKED: string; CANCEL: string };
    Feature: { MULTISELECT_ENABLED: string };
    ViewId: { DOCS: string };
    DocsView: new (id?: string) => {
      setMimeTypes(m: string): unknown;
      setIncludeFolders(b: boolean): unknown;
      setSelectFolderEnabled(b: boolean): unknown;
    };
    PickerBuilder: new () => PickerBuilder;
  };
};
type PickerBuilder = {
  addView(v: unknown): PickerBuilder;
  enableFeature(f: string): PickerBuilder;
  setMaxItems(n: number): PickerBuilder;
  setOAuthToken(t: string): PickerBuilder;
  setDeveloperKey(k: string): PickerBuilder;
  setAppId(id: string): PickerBuilder;
  setOrigin(o: string): PickerBuilder;
  setTitle(t: string): PickerBuilder;
  setCallback(cb: (d: PickerData) => void): PickerBuilder;
  build(): { setVisible(b: boolean): void };
};
type Gapi = { load(lib: string, o: { callback(): void; onerror(): void }): void };

const w = window as unknown as { google?: GoogleNs; gapi?: Gapi };

function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error("Google could not be reached. Check the internet and try again"));
    document.head.appendChild(s);
  });
}

let ready: Promise<void> | null = null;
/** Both Google scripts, once. */
export function loadGoogle(): Promise<void> {
  ready ??= Promise.all([
    loadScript("https://accounts.google.com/gsi/client"),
    loadScript("https://apis.google.com/js/api.js").then(
      () =>
        new Promise<void>((resolve, reject) =>
          w.gapi!.load("picker", { callback: resolve, onerror: () => reject(new Error("Google's file picker did not load. Try again")) }),
        ),
    ),
  ]).then(() => undefined);
  ready.catch(() => { ready = null; });
  return ready;
}

/** The token, only while it is good (a minute's margin). In memory only. */
let token: { value: string; until: number } | null = null;

/** Ask Google for a token: a popup the first time, quiet after that while this tab is open. */
export function signIn(s: DriveSettings): Promise<string> {
  if (token && token.until > Date.now()) return Promise.resolve(token.value);
  return new Promise((resolve, reject) => {
    const client = w.google!.accounts.oauth2.initTokenClient({
      client_id: s.clientId,
      scope: DRIVE_SCOPE,
      prompt: "",
      callback: (r) => {
        if (!r.access_token) return reject(new Error("Google did not sign you in. Try again"));
        const secs = Number(r.expires_in) || 3600;
        token = { value: r.access_token, until: Date.now() + (secs - 60) * 1000 };
        resolve(r.access_token);
      },
      error_callback: (e) =>
        reject(new Error(e.type === "popup_failed_to_open" ? "Allow pop-ups for this site, then try again" : "Google sign-in was closed")),
    });
    client.requestAccessToken({ prompt: "" });
  });
}

/** Show Google's picker; resolves with the chosen files ([] when closed). */
export function pick(s: DriveSettings, accessToken: string, mimeTypes: readonly string[], max: number): Promise<PickedDoc[]> {
  const g = w.google!.picker;
  return new Promise((resolve) => {
    const view = new g.DocsView(g.ViewId.DOCS);
    view.setMimeTypes(mimeTypes.join(","));
    view.setIncludeFolders(true);
    view.setSelectFolderEnabled(false);
    new g.PickerBuilder()
      .addView(view)
      .enableFeature(g.Feature.MULTISELECT_ENABLED)
      .setMaxItems(max)
      .setOAuthToken(accessToken)
      .setDeveloperKey(s.apiKey)
      .setAppId(s.appId)
      .setOrigin(window.location.origin)
      .setTitle("Choose files for your post")
      .setCallback((d) => {
        if (d.action === g.Action.PICKED) resolve((d.docs ?? []).map(({ id, name, mimeType, sizeBytes }) => ({ id, name, mimeType, sizeBytes })));
        else if (d.action === g.Action.CANCEL) resolve([]);
      })
      .build()
      .setVisible(true);
  });
}
