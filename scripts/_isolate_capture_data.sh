#!/usr/bin/env bash
# Run only inside the private mount namespace created by capture_session.sh.
set -euo pipefail

data_dir="$1"
work_dir="$2"
shift 2

# Keep a reference to the current workspace while covering the original data tree.
exec 9<"$work_dir"
mount -t tmpfs -o mode=0755,size=1m,nodev,nosuid tmpfs "$data_dir"
mkdir -p "$work_dir"
mount --no-canonicalize --bind /proc/self/fd/9 "$work_dir"
exec 9<&-

cd "$work_dir"
exec "$@"
