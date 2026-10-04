import { MockAdapter } from "./mockAdapter";
import type { DataAdapter } from "./types";

/** Switch to `new HttpAdapter(import.meta.env.VITE_API_URL)` when the API is up. */
export const adapter: DataAdapter = new MockAdapter();
export * from "./types";
