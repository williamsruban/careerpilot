#!/bin/sh
# Apply migrations against the mounted SQLite file, then start the server.
# `migrate deploy` is idempotent and never prompts, which is what a container
# restart needs.
set -e

: "${DATABASE_URL:?DATABASE_URL must be set (see .env.example)}"

mkdir -p "$(dirname "${DATABASE_URL#file:}")"

echo "Applying database migrations to ${DATABASE_URL}"
npx prisma migrate deploy

echo "Starting CareerPilot on ${HOSTNAME:-0.0.0.0}:${PORT:-3000}"
exec node server.js
