#!/bin/zsh
# Double-click this file in Finder to start Timetable Studio.
#
# It starts BOTH halves of the system — the server that holds the accounts and
# the QR cards, and the app you look at — waits until the server actually
# answers, then opens the browser. Closing this Terminal window stops both.
#
# The server keeps its database in backend/.pgdata, so accounts and issued QR
# cards are still there tomorrow. (`npm run dev:embedded` is the throwaway
# version — it wipes everything on every run. This launcher never uses it.)

set -e
ROOT="$(cd "$(dirname "$0")" && pwd)"
APP_PORT=5180
API_PORT=4000
LOG="$ROOT/backend/dev-server.log"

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

api_up() { curl -fsS -m 2 -o /dev/null "http://localhost:$API_PORT/health" 2>/dev/null; }

API_PID=""
stop_all() {
  if [ -n "$API_PID" ]; then
    echo "\nStopping the server…"
    kill "$API_PID" 2>/dev/null || true
    wait "$API_PID" 2>/dev/null || true
  fi
}
trap stop_all EXIT INT TERM

if api_up; then
  echo "  Server already running on port $API_PORT — leaving it alone."
else
  echo "  Starting the server (accounts, QR cards, timetables)…"
  (cd "$ROOT/backend" && npm run dev:local) > "$LOG" 2>&1 &
  API_PID=$!

  # First start builds the database, so allow a generous wait.
  for i in {1..60}; do
    if api_up; then break; fi
    if ! kill -0 "$API_PID" 2>/dev/null; then
      echo
      echo "  The server stopped while starting up. Last lines of the log:"
      echo
      tail -20 "$LOG"
      echo
      read "?Press return to close."
      exit 1
    fi
    sleep 2
  done

  if ! api_up; then
    echo
    echo "  The server did not come up in time. Full log: $LOG"
    echo
    tail -20 "$LOG"
    echo
    read "?Press return to close."
    exit 1
  fi
  echo "  Server ready on http://localhost:$API_PORT"
fi

# HTTPS certificate for this Mac and the phone (made once, refreshed when the
# wifi address changes). This Mac is asked once to trust it — macOS shows a
# password prompt — so the browser here opens without a warning.
CA_PEM="$(node "$ROOT/app/scripts/dev-cert.mjs")"
if ! security find-certificate -c "Timetable Studio local dev" >/dev/null 2>&1; then
  echo "  Trusting the local HTTPS certificate on this Mac (one time)…"
  security add-trusted-cert -r trustRoot -k "$HOME/Library/Keychains/login.keychain-db" "$CA_PEM" \
    || echo "  Skipped. The browser will warn once; choose to continue."
fi
PHONE_HOST="$(scutil --get LocalHostName 2>/dev/null || hostname -s).local"

echo
echo "  Timetable Studio  →  https://localhost:$APP_PORT"
echo "  On a phone (same wifi)  →  https://$PHONE_HOST:$APP_PORT"
echo "    First time on the phone: open https://$PHONE_HOST:$APP_PORT/dev-ca.crt"
echo "    and install it to remove the \"not private\" warning (see docs/STATUS.md)."
echo "  Leave this window open. Close it to stop everything."
echo "  Server log: $LOG"
echo

# Give Vite a moment to bind the port, then open the browser.
( sleep 3; open "https://localhost:$APP_PORT" ) &

cd "$ROOT/app"
npm run dev -- --port "$APP_PORT" --strictPort
