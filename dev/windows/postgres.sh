#!/bin/bash
# A PostgreSQL server of its own for one GitHub run on Windows, with the test data. The same
# address, user and password as the one of compose.yaml.
set -e
export PATH="$(cygpath "$PGBIN"):$PATH" PGPASSWORD=angkor PGCLIENTENCODING=UTF8
data="$RUNNER_TEMP/pg"
echo angkor > "$RUNNER_TEMP/pw"
initdb -D "$data" -U angkor -A scram-sha-256 --pwfile="$RUNNER_TEMP/pw" -E UTF8 --locale=C > /dev/null
pg_ctl -D "$data" -o "-p 54329 -c listen_addresses=localhost" -l "$RUNNER_TEMP/pg.log" -w start > /dev/null
createdb -h localhost -p 54329 -U angkor angkordb_dev
psql -h localhost -p 54329 -U angkor -d angkordb_dev -v ON_ERROR_STOP=1 -q -f dev/seed.sql
psql -h localhost -p 54329 -U angkor -d angkordb_dev -Atc "select version()"
