#!/bin/zsh
# Double-click this file in Finder to start Timetable Studio. Closing this
# Terminal window stops it.
#
# It runs app + server on one https address, port 8443 (what the always-on
# server did until 2026-11-23; that one is switched off): this Mac, other
# computers on the wifi and the phone app (https://<tailscale-ip>:8443 over
# Tailscale) reach it only while this window is open.
#
# The database lives in backend/.pgdata (port 55432), so accounts and issued QR
# cards are still there tomorrow. For editing the app with live reload, close
# this window and use `cd backend && npm run dev:local` + `cd app && npm run dev`.

set -e
ROOT="$(cd "$(dirname "$0")" && pwd)"
PORT=8443
mkdir -p "$ROOT/backend/logs"
LOG="$ROOT/backend/logs/server.out.log"

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is not installed."
  echo "Get it from https://nodejs.org (the LTS build), then run this again."
  echo
  read "?Press return to close."
  exit 1
fi

if [ ! -d "$ROOT/app/node_modules" ] || [ ! -d "$ROOT/backend/node_modules" ]; then
  echo "First run — installing dependencies. This takes a minute."
  [ -d "$ROOT/app/node_modules" ] || (cd "$ROOT/app" && npm install)
  [ -d "$ROOT/backend/node_modules" ] || (cd "$ROOT/backend" && npm install)
fi

up() { curl -fsSk -m 2 -o /dev/null "https://localhost:$PORT/health" 2>/dev/null; }

if up; then
  echo "  Timetable Studio is already running on port $PORT — opening it."
  open "https://localhost:$PORT"
  sleep 2
  exit 0
fi

# HTTPS certificate for this Mac and the phone (made once, refreshed when the
# wifi address changes). This Mac is asked once to trust it.
CA_PEM="$(node "$ROOT/app/scripts/dev-cert.mjs")"
if ! security find-certificate -c "Timetable Studio local dev" >/dev/null 2>&1; then
  echo "  Trusting the local HTTPS certificate on this Mac (one time)…"
  security add-trusted-cert -r trustRoot -k "$HOME/Library/Keychains/login.keychain-db" "$CA_PEM" \
    || echo "  Skipped. The browser will warn once; choose to continue."
fi

# No version starts unless every check passed on this exact code. Unchanged code
# was already checked and starts at once; after a change this takes ~6 minutes.
[ ! -f "$ROOT/scripts/gate/gate.mjs" ] || echo "  Checking this version (all tests; ~6 minutes when the code has changed)…"
[ ! -f "$ROOT/scripts/gate/gate.mjs" ] || node "$ROOT/scripts/gate/gate.mjs" --if-changed || {
  echo
  echo "  This version is not started: a check above failed."
  echo "  Fix it, or go back to the last good version, then open this again."
  read "?Press return to close."
  exit 1
}

echo "  Getting the app ready…"
(cd "$ROOT/app" && npm run build >/dev/null 2>&1) || {
  echo "  The app did not build. Run 'cd app && npm run build' to see why."
  read "?Press return to close."
  exit 1
}

echo "  Starting Timetable Studio…"
(
  cd "$ROOT/backend"
  PORT=$PORT APP_DIR="$ROOT/app/dist" \
  TLS_CERT="$ROOT/app/.certs/dev-cert.pem" TLS_KEY="$ROOT/app/.certs/dev-key.pem" \
  exec node node_modules/tsx/dist/cli.mjs scripts/dev-local.mts
) >> "$LOG" 2>&1 &
SERVER_PID=$!

STOPPED=""
stop_all() {
  # zsh: a trap set inside a function is the function's own, so a flag keeps this to one run.
  [ -n "$STOPPED" ] && return
  STOPPED=1
  echo "\n  Stopping Timetable Studio…"
  kill "$SERVER_PID" 2>/dev/null || true
  wait "$SERVER_PID" 2>/dev/null || true
}
trap stop_all EXIT INT TERM HUP

# A first start builds the database, so allow a generous wait.
for i in {1..60}; do
  up && break
  if ! kill -0 "$SERVER_PID" 2>/dev/null; then
    echo "\n  It stopped while starting. Last lines of $LOG:\n"
    tail -20 "$LOG"
    read "?Press return to close."
    exit 1
  fi
  sleep 2
done
if ! up; then
  echo "\n  It did not come up in time. Last lines of $LOG:\n"
  tail -20 "$LOG"
  read "?Press return to close."
  exit 1
fi

HOST="$(scutil --get LocalHostName 2>/dev/null || hostname -s).local"
echo
echo "  Timetable Studio  →  https://localhost:$PORT"
echo "  Other computers on the wifi  →  https://$HOST:$PORT"
echo "  Phone app (Tailscale)  →  https://<tailscale-ip>:$PORT"
echo "  Leave this window open. Close it to stop everything."
echo "  Log: $LOG"
echo
open "https://localhost:$PORT"
wait "$SERVER_PID"
