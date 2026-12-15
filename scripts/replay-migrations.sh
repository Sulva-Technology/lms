#!/usr/bin/env bash
# Replays every migration, in order, into a throwaway database on a plain
# Postgres, then loads supabase/seed.sql. Proves the migration set applies
# cleanly without Docker or a hosted project.
#
#   PGURL=postgres://postgres@localhost:5432/postgres scripts/replay-migrations.sh
set -euo pipefail
export PGOPTIONS="${PGOPTIONS:---client-min-messages=warning}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PGURL="${PGURL:-postgres://postgres@localhost:5432/postgres}"
DB="${REPLAY_DB:-sulva_replay}"
ADMIN_URL="$PGURL"
TARGET_URL="${PGURL%/*}/$DB"

psql "$ADMIN_URL" -v ON_ERROR_STOP=1 -q -c "DROP DATABASE IF EXISTS $DB" -c "CREATE DATABASE $DB"
psql "$TARGET_URL" -v ON_ERROR_STOP=1 -q -f "$ROOT/supabase/shim/supabase-shim.sql"
for file in "$ROOT"/supabase/migrations/*.sql; do
  echo "applying $(basename "$file")"
  psql "$TARGET_URL" -v ON_ERROR_STOP=1 -q -f "$file" > /dev/null
done
if [ "${SKIP_SEED:-0}" != "1" ]; then
  echo "applying seed.sql"
  psql "$TARGET_URL" -v ON_ERROR_STOP=1 -q -f "$ROOT/supabase/seed.sql" > /dev/null
fi
echo "replay ok: $(ls "$ROOT"/supabase/migrations/*.sql | wc -l) migrations into $DB"
