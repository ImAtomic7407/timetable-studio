import type { Plugin } from "vite";
export declare function drivePage(rules: { page: string; csp: string; coop: string; referrer: string; drops: readonly string[] }): Plugin;
