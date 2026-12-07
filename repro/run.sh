#!/bin/sh
# One command for the reproductions: builds net-guard from this checkout, installs the
# third-party packages of repro/package.json (exact versions, no install scripts) and runs every
# repro script in a container without network. Exits non-zero if any of them fails.
set -eu
cd "$(dirname "$0")/.."
pnpm install --frozen-lockfile
pnpm run build
pnpm --dir repro install --frozen-lockfile --ignore-scripts
status=0
docker compose -f repro/compose.yml run --rm ssrf-compare || status=$?
docker compose -f repro/compose.yml down --volumes --remove-orphans >/dev/null 2>&1 || true
exit "$status"
