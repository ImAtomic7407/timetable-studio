/**
 * HTTPS for the dev server, so a phone on the same wifi gets the whole app —
 * camera QR sign-in included, which browsers only allow on a secure address.
 *
 * Makes (once) a small local certificate authority in app/.certs, then a server
 * certificate signed by it for localhost, this Mac's .local name and its current
 * network addresses. The server certificate is remade whenever those addresses
 * change, so a new wifi just works on the next start.
 *
 * The authority may only vouch for local names and private addresses (name
 * constraints), so trusting it on a phone can't be used against real websites.
 * Its key stays in app/.certs, which git ignores.
 *
 * Extra names or addresses (say a local domain like timetable.college.lan, or a
 * fixed IP) go in DEV_HOSTS in app/.env.local, comma-separated. Nothing else
 * needs editing: the certificate is remade on the next start. Allowed: *.local,
 * *.lan, *.internal, *.test, *.home.arpa and private IPs. A public domain gets
 * a real certificate from its host instead (see docs/STATUS.md).
 *
 *   node scripts/dev-cert.mjs     prints where the files are
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", ".certs");
export const CA_CERT = path.join(dir, "dev-ca.pem");
/** The same authority in the form phones install (DER). */
export const CA_DER = path.join(dir, "dev-ca.cer");
const CA_KEY = path.join(dir, "dev-ca-key.pem");
const CERT = path.join(dir, "dev-cert.pem");
const KEY = path.join(dir, "dev-key.pem");
const NAMES = path.join(dir, "dev-cert-names.json");

export function lanAddresses() {
  return Object.values(os.networkInterfaces())
    .flat()
    .filter((a) => a && a.family === "IPv4" && !a.internal)
    .map((a) => a.address);
}

export function localHostName() {
  try {
    return execFileSync("scutil", ["--get", "LocalHostName"], { encoding: "utf8" }).trim() + ".local";
  } catch {
    return os.hostname().replace(/\.local$/, "") + ".local";
  }
}

function openssl(args) {
  execFileSync("openssl", args, { stdio: "pipe" });
}

function makeAuthority() {
  const cnf = path.join(dir, "ca.cnf");
  fs.writeFileSync(
    cnf,
    [
      "[req]",
      "distinguished_name = dn",
      "x509_extensions = ext",
      "prompt = no",
      "[dn]",
      "CN = Timetable Studio local dev",
      "[ext]",
      "basicConstraints = critical, CA:true, pathlen:0",
      "keyUsage = critical, keyCertSign, cRLSign",
      "subjectKeyIdentifier = hash",
      "nameConstraints = critical, permitted;DNS:localhost, permitted;DNS:local, " +
        "permitted;DNS:lan, permitted;DNS:internal, permitted;DNS:home.arpa, permitted;DNS:test, " +
        "permitted;IP:127.0.0.0/255.0.0.0, permitted;IP:10.0.0.0/255.0.0.0, " +
        "permitted;IP:172.16.0.0/255.240.0.0, permitted;IP:192.168.0.0/255.255.0.0, " +
        "permitted;IP:100.64.0.0/255.192.0.0",
    ].join("\n"),
  );
  openssl(["req", "-x509", "-new", "-newkey", "rsa:2048", "-nodes", "-sha256", "-days", "3650",
    "-keyout", CA_KEY, "-out", CA_CERT, "-config", cnf]);
  fs.rmSync(cnf);
  fs.chmodSync(CA_KEY, 0o600);
}

function makeServerCert(dns, ips) {
  const cnf = path.join(dir, "cert.cnf");
  const csr = path.join(dir, "dev.csr");
  const alt = [...dns.map((d, i) => `DNS.${i + 1} = ${d}`), ...ips.map((ip, i) => `IP.${i + 1} = ${ip}`)];
  fs.writeFileSync(
    cnf,
    [
      "[req]",
      "distinguished_name = dn",
      "prompt = no",
      "[dn]",
      "CN = Timetable Studio (this Mac)",
      "[ext]",
      "basicConstraints = critical, CA:false",
      "keyUsage = critical, digitalSignature, keyEncipherment",
      "extendedKeyUsage = serverAuth",
      "subjectAltName = @alt",
      "[alt]",
      ...alt,
    ].join("\n"),
  );
  openssl(["req", "-new", "-newkey", "rsa:2048", "-nodes", "-keyout", KEY, "-out", csr, "-config", cnf]);
  // Apple refuses server certificates valid for more than 825 days.
  openssl(["x509", "-req", "-in", csr, "-CA", CA_CERT, "-CAkey", CA_KEY, "-CAcreateserial",
    "-days", "800", "-sha256", "-out", CERT, "-extfile", cnf, "-extensions", "ext"]);
  fs.rmSync(cnf);
  fs.rmSync(csr);
  fs.chmodSync(KEY, 0o600);
}

/** DEV_HOSTS from the environment, else from app/.env.local or app/.env. */
function extraHosts(given) {
  let raw = given ?? process.env.DEV_HOSTS;
  if (raw === undefined) {
    for (const file of [".env.local", ".env"]) {
      const p = path.join(dir, "..", file);
      if (!fs.existsSync(p)) continue;
      const line = fs.readFileSync(p, "utf8").split("\n").find((l) => /^\s*DEV_HOSTS\s*=/.test(l));
      if (line) {
        raw = line.split("=").slice(1).join("=").trim().replace(/^["']|["']$/g, "");
        break;
      }
    }
  }
  return (raw ?? "").split(",").map((h) => h.trim()).filter(Boolean);
}

const isIp = (h) => /^\d{1,3}(\.\d{1,3}){3}$/.test(h);

/** Returns the key and certificate for the dev server, making them if needed. */
export function ensureDevCert(devHosts) {
  fs.mkdirSync(dir, { recursive: true });
  if (!fs.existsSync(CA_CERT) || !fs.existsSync(CA_KEY)) makeAuthority();
  if (!fs.existsSync(CA_DER)) openssl(["x509", "-in", CA_CERT, "-outform", "der", "-out", CA_DER]);

  const extra = extraHosts(devHosts);
  const dns = [...new Set(["localhost", localHostName(), ...extra.filter((h) => !isIp(h))])];
  const ips = [...new Set(["127.0.0.1", ...lanAddresses(), ...extra.filter(isIp)])];
  const wanted = JSON.stringify({ dns, ips });
  const have = fs.existsSync(NAMES) ? fs.readFileSync(NAMES, "utf8") : "";
  if (have !== wanted || !fs.existsSync(CERT) || !fs.existsSync(KEY)) {
    makeServerCert(dns, ips);
    fs.writeFileSync(NAMES, wanted);
  }
  return { key: fs.readFileSync(KEY), cert: fs.readFileSync(CERT) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  ensureDevCert();
  console.log(CA_CERT);
}
