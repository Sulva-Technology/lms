#!/usr/bin/env bash
# Replays the migrations and seed, then runs every supabase/tests/*.sql file as
# the seeded people, so row-level security is proven against a real database
# rather than read off the migration text.
#
#   PGURL=postgres://postgres:postgres@localhost:5432/postgres npm run check:policies
set -euo pipefail
export PGOPTIONS="${PGOPTIONS:---client-min-messages=warning}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PGURL="${PGURL:-postgres://postgres@localhost:5432/postgres}"
DB="${REPLAY_DB:-sulva_replay}"
REPLAY_DB="$DB" PGURL="$PGURL" bash "$ROOT/scripts/replay-migrations.sh" > /dev/null
TARGET_URL="${PGURL%/*}/$DB"
count=0
for file in "$ROOT"/supabase/tests/[0-9]*.sql; do
  [ -e "$file" ] || continue
  echo "checking $(basename "$file")"
  cat "$ROOT/supabase/tests/_helpers.sql" "$file" | psql "$TARGET_URL" -v ON_ERROR_STOP=1 -q -X > /dev/null
  count=$((count + 1))
done
echo "policies ok: $count files"
