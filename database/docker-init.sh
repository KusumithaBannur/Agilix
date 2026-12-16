#!/bin/sh
# Run once by the postgres image, after schema.sql, when the database volume is first created.
# Creates the app's own user, which can read and write data but cannot change or drop tables
# (the same as step 1 of "Getting started" in the README).
set -e
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  -v app_password="$APP_DB_PASSWORD" <<'SQL'
CREATE ROLE sprintplanner LOGIN PASSWORD :'app_password';
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO sprintplanner;
SQL
