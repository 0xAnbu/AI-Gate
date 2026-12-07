#!/usr/bin/env bash
# Evidencia reproducible de identidad de ejecución (E9, cgroups v2) — kernel real, sin sudo.
#
#   unshare -rnm --fork bash docs/evidence/e9/cgroups-identity.sh
#
# Lanza DOS ejecuciones independientes en scopes cgroup v2 propios dentro del mismo network
# namespace, un proceso ajeno fuera de todo scope, y consulta la identidad antes y después.
# Solo escribe en un directorio temporal; no toca el firewall ni cgroups ajenos.
set -u
REPO="$(cd -P "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
PY="$REPO/.venv/bin/python"
OUT="${OUT:-$(mktemp -d)}"
echo "salida=$OUT"
echo "uid=$(id -u) uid_map=$(tr '\n' ';' < /proc/self/uid_map) netns=$(readlink /proc/self/ns/net)"

"$PY" -m aigate.execution launch --record "$OUT/exec-a.json" \
    --agent lab-agent --provider lab --route local \
    -- /bin/sh -c 'sh -c "sleep 1.2" & sleep 1.8' > "$OUT/launch-a.out" 2> "$OUT/launch-a.err" &
A=$!
"$PY" -m aigate.execution launch --record "$OUT/exec-b.json" \
    --agent otro-agente -- /bin/sh -c 'sleep 1.8' > "$OUT/launch-b.out" 2> "$OUT/launch-b.err" &
B=$!
sleep 1.0
sleep 1.5 > /dev/null & FOREIGN=$!

"$PY" -m aigate.execution verify --record "$OUT/exec-a.json" --json > "$OUT/verify-a.json"
echo "a_exit=$?"
"$PY" -m aigate.execution verify --record "$OUT/exec-b.json" --json > "$OUT/verify-b.json"
echo "b_exit=$?"
echo "foreign_pid=$FOREIGN"
wait "$A" > /dev/null; echo "launch_a_exit=$?"
wait "$B" > /dev/null; echo "launch_b_exit=$?"
"$PY" -m aigate.execution verify --record "$OUT/exec-a.json" --json > "$OUT/after-a.json"
echo "after_exit=$?"  # 1 = NOT_RUNNING: la ejecución terminó, ya no se acredita
