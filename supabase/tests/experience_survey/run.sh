#!/bin/sh
# Rollback test for the «تقييم التجربة» migration (68 checks). It touches nothing for good:
# everything runs in ONE transaction that ends with a deliberate error carrying the report, so Postgres rolls it all back.
#
#   ./run.sh | psql -1 "$DATABASE_URL"        # psql prints the report as the final ERROR text; no rows are kept
#   ./run.sh > /tmp/survey-test.sql           # or paste the file into the SQL editor / execute_sql as ONE statement batch
#
# The pieces are glued as: 1-head.sql (helpers + a snapshot of the rest of the database), the migration itself,
# 2-checks.sql (policies, limits, RPC, cascade, anon/customer/admin roles), 3-report.sql (raises the report).
# The expected result is "SURVEY-REPORT passed=68 failed=0". Needs at least one admin and one customer profile.
set -e
here=$(cd "$(dirname "$0")" && pwd)
cat "$here/1-head.sql" "$here/../../migrations/20270108_experience_survey.sql" "$here/2-checks.sql" "$here/3-report.sql"
