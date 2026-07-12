#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DB_URL="${DATABASE_URL:-postgres://postgres:postgres@localhost:5432/threadforge}"

if ! command -v psql >/dev/null 2>&1; then
  echo "psql is required to apply migrations"
  exit 1
fi

for migration in "$ROOT_DIR"/database/migrations/*.sql; do
  echo "Applying migration: $migration"
  psql "$DB_URL" -v ON_ERROR_STOP=1 -f "$migration"
done

echo "All migrations applied."
