import { defineConfig, loadEnv, type Plugin, type ProxyOptions } from "vite";
import react from "@vitejs/plugin-react";
import fs from "fs";
import path from "path";
import { CA_DER, ensureDevCert, localHostName } from "./scripts/dev-cert.mjs";
import { fillIndex } from "./scripts/boot-colours.mjs";
import { drivePage } from "./scripts/drive-page.mjs";
import { DRIVE_COOP, DRIVE_CSP, DRIVE_DROPS, DRIVE_PAGE, DRIVE_REFERRER } from "../shared/timetable-core/src/drivePage";

/**
 * Serves the dev certificate authority at /dev-ca.crt, so a phone can install
 * it once and stop showing the "not private" warning, and prints the phone
 * addresses when the server starts.
 */
function phoneAccess(https: boolean, env: Record<string, string>): Plugin {
  return {
    name: "phone-access",
    configureServer(server) {
      if (!https) return;
      server.middlewares.use("/dev-ca.crt", (_req, res) => {
        res.setHeader("Content-Type", "application/x-x509-ca-cert");
        res.setHeader("Content-Disposition", 'attachment; filename="timetable-studio-dev.crt"');
        res.end(fs.readFileSync(CA_DER));
      });
      server.httpServer?.once("listening", () => {
        const port = server.config.server.port;
        setTimeout(() => {
          console.log(`  ➜  Phone:   https://${localHostName()}:${port}/  (same wifi)`);
          for (const h of (env.DEV_HOSTS ?? "").split(",").map((x) => x.trim()).filter(Boolean)) {
            console.log(`  ➜  Also:    https://${h}:${port}/`);
          }
          console.log(`  ➜  Trust:   open /dev-ca.crt on the phone once to remove the warning\n`);
        }, 50);
      });
    },
  };
}

/**
 * The loading screen and browser colours in index.html come from src/styles/tokens.css,
 * so a colour is changed in that one file (scripts/boot-colours.mjs).
 */
function tokenColours(): Plugin {
  const tokens = path.resolve(__dirname, "src/styles/tokens.css");
  return {
    name: "token-colours",
    transformIndexHtml: { order: "pre", handler: (html) => fillIndex(html, fs.readFileSync(tokens, "utf8")) },
  };
}

/**
 * Forward API calls. The API's HSTS header is dropped: over the dev https it
 * would make the browser force https on every localhost port for a year.
 */
function forward(target: string): ProxyOptions {
  return {
    target,
    changeOrigin: true,
    xfwd: true,
    configure: (proxy) => {
      proxy.on("proxyRes", (res) => {
        delete res.headers["strict-transport-security"];
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  // Plain http only if asked for (DEV_HTTP=1); otherwise https, so the camera,
  // and everything else a browser keeps for secure pages, works on a phone too.
  const https = env.DEV_HTTP !== "1";
  // The page talks to the API through this server, so a phone only ever needs
  // the one secure address and nothing is blocked as mixed content.
  const api = env.API_PROXY_TARGET || env.VITE_API_URL || "http://localhost:4000";
  // Cross-origin isolation lets the face reader use every processor thread
  // (it reads a face several times faster). "credentialless" keeps Google Fonts
  // working; Safari ignores it and stays on one thread. The real web server
  // must send the same two headers. The Google Drive page alone goes without
  // them (drivePage, same headers as the live server's web.ts).
  const isolated = {
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Embedder-Policy": "credentialless",
  };

  return {
    plugins: [
      drivePage({ page: DRIVE_PAGE, csp: DRIVE_CSP, coop: DRIVE_COOP, referrer: DRIVE_REFERRER, drops: DRIVE_DROPS }),
      react(),
      tokenColours(),
      phoneAccess(https, env),
    ],
    resolve: {
      alias: {
        "@core": path.resolve(__dirname, "../shared/timetable-core/src"),
        "@face": path.resolve(__dirname, "../shared/face-engine"),
      },
    },
    server: {
      port: 5180,
      host: true,
      https: https ? ensureDevCert(env.DEV_HOSTS) : undefined,
      headers: isolated,
      proxy: {
        "/api": { ...forward(api), ws: true },
        "/health": forward(api),
      },
      fs: {
        allow: [".."],
      },
    },
    preview: { headers: isolated },
    // Two pages: the app, and the Google Drive tab (src/drive/main.ts), which shares none of the app's code.
    build: {
      rollupOptions: {
        input: { main: path.resolve(__dirname, "index.html"), drive: path.resolve(__dirname, "drive.html") },
      },
    },
  };
});
