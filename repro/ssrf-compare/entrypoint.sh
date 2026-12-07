#!/bin/sh
# Runs inside the container (network_mode: none, cap NET_ADMIN): puts the lab addresses on the
# loopback interface and points the resolver at the fake DNS server the harness starts on 127.0.0.1:53.
# Nothing here can reach another machine: the container has no interface but the loopback.
set -eu
ip addr add 10.0.0.5/32 dev lo
ip addr add 169.254.169.254/32 dev lo
ip addr add 93.184.215.14/32 dev lo
ip -6 addr add 64:ff9b::7f00:1/128 dev lo
echo 'nameserver 127.0.0.1' > /etc/resolv.conf
exec node /repo/repro/ssrf-compare/compare.mjs "$@"
