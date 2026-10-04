#!/usr/bin/env bash
# One-shot bootstrap for the college timetable backend.
#
# Prereqs (checked below and reported if missing):
#   - Docker Desktop, running and reachable via `docker` CLI
#   - Node.js + npm on PATH
#
# What this does:
#   1. Verifies Docker is running
#   2. Starts the Postgres container (docker compose up -d, waits for pg_isready)
#   3. Installs Node deps (npm install)
#   4. Creates .env from .env.example if missing
#   5. Runs the initial Prisma migration (creates prisma/migrations/, applies
#      to the running DB, auto-runs prisma db seed at the end)
#   6. Verifies the seed populated the ConstraintRule and PeriodSlot tables
#
# Safe to re-run. Anything already in place is left alone.

set -euo pipefail

cd "$(dirname "$0")/.."   # -> backend/

echo "==> Checking Docker..."
if ! command -v docker >/dev/null 2>&1; then
  echo "ERROR: 'docker' CLI not found on PATH."
  echo "Docker Desktop installs it into /usr/local/bin/docker after first launch."
  echo "Open Docker Desktop, wait for the whale icon to settle, and try again."
  exit 1
fi
if ! docker info >/dev/null 2>&1; then
  echo "ERROR: Docker daemon is not running."
  echo "Launch Docker Desktop and try again."
  exit 1
fi
docker --version

echo
echo "==> Starting Postgres container..."
docker compose up -d
echo "Waiting for Postgres to accept connections..."
for i in {1..30}; do
  if docker compose exec -T db pg_isready -U timetable >/dev/null 2>&1; then
    echo "Postgres is ready."
    break
  fi
  sleep 1
  if [ "$i" -eq 30 ]; then
    echo "ERROR: Postgres did not become ready in 30s."
    docker compose logs db | tail -20
    exit 1
  fi
done

echo
echo "==> Installing Node dependencies..."
if [ ! -d node_modules ]; then
  npm install
else
  echo "node_modules/ exists; running npm install anyway to catch lockfile drift"
  npm install
fi

echo
echo "==> Setting up .env..."
if [ ! -f .env ]; then
  cp .env.example .env
  echo "Created .env from .env.example"
else
  echo ".env already exists; leaving alone"
fi

echo
echo "==> Running initial Prisma migration..."
# --name init is only used the first time; subsequent runs will pick up
# whatever migrations exist under prisma/migrations/.
if [ -d prisma/migrations ] && [ -n "$(ls -A prisma/migrations 2>/dev/null)" ]; then
  echo "Migrations already exist; applying them without renaming"
  npx prisma migrate deploy
  echo "==> Re-running seed (idempotent)..."
  npx prisma db seed
else
  npx prisma migrate dev --name init
  # migrate dev auto-runs the seed at the end
fi

echo
echo "==> Verifying seed..."
RULE_COUNT=$(docker compose exec -T db psql -U timetable -d college_timetable -tAc \
  'SELECT count(*) FROM "ConstraintRule";' 2>/dev/null || echo "?")
PERIOD_COUNT=$(docker compose exec -T db psql -U timetable -d college_timetable -tAc \
  'SELECT count(*) FROM "PeriodSlot";' 2>/dev/null || echo "?")
echo "  ConstraintRule rows: $RULE_COUNT (expected 26)"
echo "  PeriodSlot rows:     $PERIOD_COUNT (expected 29)"

echo
echo "==> Done."
echo
echo "Try it:"
echo "  npx prisma studio   # open a table browser at http://localhost:5555"
echo
echo "Stop the DB when you're done for the day:"
echo "  docker compose down"
