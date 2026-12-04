import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import type { Express } from "express";

/**
 * Start the server: https when TLS_CERT and TLS_KEY name the certificate and
 * its key (PEM files), plain http otherwise (this Mac, or behind a proxy that
 * does https and sets TRUST_PROXY). With https, HTTP_REDIRECT_PORT (e.g. 80)
 * also listens on plain http and sends every visitor to the https address,
 * answering nothing else there.
 */
export function startServer(app: Express, port: number, onListening: (secure: boolean) => void): http.Server {
  const cert = process.env.TLS_CERT?.trim();
  const key = process.env.TLS_KEY?.trim();
  if (!!cert !== !!key) throw new Error("Set both TLS_CERT and TLS_KEY for https, or neither.");
  if (!cert || !key) return http.createServer(app).listen(port, () => onListening(false));

  const server = https.createServer({ cert: fs.readFileSync(cert), key: fs.readFileSync(key), minVersion: "TLSv1.2" }, app);
  server.listen(port, () => onListening(true));
  const redirectPort = Number(process.env.HTTP_REDIRECT_PORT);
  if (Number.isInteger(redirectPort) && redirectPort > 0) http.createServer(redirectToHttps(port)).listen(redirectPort);
  return server;
}

/** Plain http → the same path on https. The host is taken from the request, without its port. */
export function redirectToHttps(httpsPort: number) {
  return (req: http.IncomingMessage, res: http.ServerResponse) => {
    const host = (req.headers.host ?? "").replace(/:\d+$/, "");
    // Only a plain host name or address: anything else could send the visitor somewhere else.
    if (!/^[a-z0-9.-]+$/i.test(host) && !/^\[[0-9a-f:.]+\]$/i.test(host)) {
      res.writeHead(400).end();
      return;
    }
    const where = `https://${host}${httpsPort === 443 ? "" : `:${httpsPort}`}${req.url?.startsWith("/") ? req.url : "/"}`;
    res.writeHead(301, { Location: where }).end();
  };
}
