import type { DataAdapter, Snapshot, Unsubscribe } from "./types";

/**
 * The real backend, when there is one. Same contract as MockAdapter, so
 * swapping the export in data/adapter/index.ts is the only change needed.
 */
export class HttpAdapter implements DataAdapter {
  constructor(private baseUrl: string) {}
  private listeners = new Set<(s: Snapshot) => void>();
  private socket: WebSocket | null = null;

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
      credentials: "include",
    });
    if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
    return (await res.json()) as T;
  }

  load() { return this.request<Snapshot>("/snapshot"); }
  save(patch: Partial<Snapshot>) {
    return this.request<Snapshot>("/snapshot", { method: "PATCH", body: JSON.stringify(patch) });
  }
  reset() { return this.request<Snapshot>("/snapshot/reset", { method: "POST" }); }

  subscribe(onChange: (s: Snapshot) => void): Unsubscribe {
    this.listeners.add(onChange);
    if (!this.socket) {
      this.socket = new WebSocket(this.baseUrl.replace(/^http/, "ws") + "/live");
      this.socket.addEventListener("message", (e) => {
        const snapshot = JSON.parse(e.data as string) as Snapshot;
        for (const l of this.listeners) l(snapshot);
      });
    }
    return () => this.listeners.delete(onChange);
  }
}
