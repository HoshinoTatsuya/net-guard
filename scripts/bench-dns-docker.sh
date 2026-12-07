#!/bin/sh
# Measurement "hung DNS and the libuv thread pool" on Linux (base: node:24-bookworm-slim).
# Container without network (--network none): DNS is a server on 127.0.0.1:53 inside the container
# that never answers, except for the one legitimate name of the neighbour rows (good.example); not a
# single packet leaves. Requires a build: pnpm build.
#
#   sh scripts/bench-dns-docker.sh [dist-dir-of-previous-version]
#
# The second argument is the dist of a previous version for the "before" comparison (optional).
# Exit code 1: process DNS was delayed by hung lookups in at least one point.
set -eu
ROOT=$(cd "$(dirname "$0")/.." && pwd)
IMAGE=${NET_GUARD_BENCH_IMAGE:-node:24-bookworm-slim}
BEFORE_MOUNT=""
BEFORE_ENV=""
if [ "${1:-}" != "" ]; then
  BEFORE_MOUNT="-v $(cd "$1" && pwd):/before-dist:ro"
  BEFORE_ENV="-e NET_GUARD_BEFORE_DIST=/before-dist"
fi
test -f "$ROOT/dist/index.js" || { echo "no $ROOT/dist, run pnpm build first" >&2; exit 2; }
# shellcheck disable=SC2086
exec docker run --rm --network none -v "$ROOT:/net-guard:ro" $BEFORE_MOUNT $BEFORE_ENV -w /net-guard "$IMAGE" \
  sh -c 'echo "nameserver 127.0.0.1" > /etc/resolv.conf \
    && (node bench/dns-blackhole.cjs &) \
    && sleep 1 \
    && node bench/dns-threadpool.cjs --assert'
