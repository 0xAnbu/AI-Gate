#!/usr/bin/env bash
# Run the capture, review and control steps documented in DATA_CAPTURE.md.
set -Eeuo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
routes=(openai anthropic opencode-go)
if [[ ${INCLUDE_DEEPSEEK_DIRECT:-1} == 1 ]]; then
    routes+=(deepseek-direct)
fi

families=()
for prompt in fixtures/prompts/f*.txt; do
    family="${prompt##*/}"
    family="${family%.txt}"
    if [[ "$family" =~ ^f[1-9][0-9]*$ ]]; then
        families+=("${family^^}")
    fi
done

known_family() {
    local family
    for family in "${families[@]}"; do
        [[ "$1" != "$family" ]] || return 0
    done
    return 1
}

usage() {
    cat <<'HELP'
Uso: scripts/dataset.sh <acción> [argumentos]

  capture F1 1        Capturar un lote positivo (repetición 1-9).
  capture all         Capturar y revisar toda la matriz positiva.
  review F1 1         Revisar un lote positivo con Zeek.
  remaining           Capturar y revisar el resto de la matriz.
  pilot <ruta>        Capturar un F2 piloto para una ruta.
  accept <id>         Aceptar un manifiesto main revisado.
  accept F1 1         Aceptar todas las rutas de una repetición.
  accept F1           Aceptar todas las repeticiones de una familia.
  accept all          Aceptar toda la matriz positiva revisada.
  controls N-01       Ejecutar un control (N-01 a N-07).
  controls N-06 [cliente]  Capturar Codex, Claude y OpenCode en reposo, o solo uno.
  controls N-06-manual <cliente>  Ventana de reposo con la ruta elegida a mano.
  inventory           Generar el inventario privado y el borrador de Dataset Card.

Rutas: openai | anthropic | opencode-go | deepseek-direct.
INCLUDE_DEEPSEEK_DIRECT=0 limita los lotes a la matriz base.
HELP
}

capture_positive() {
    local provider="$1" family="$2" repetition="$3" phase="${4:-main}"
    local prompt_file="fixtures/prompts/${family,,}.txt" task_prompt
    task_prompt="$(cat "$prompt_file")" || return
    local manifest_provider="$provider"
    case "$provider" in
        opencode-go|deepseek-direct) manifest_provider=deepseek ;;
    esac
    local -a opts=(--lab-id s01 --agent "$manifest_provider" --family "$family"
        --repetition "$repetition" --phase "$phase" --prompt "$prompt_file")

    case "$provider" in
        openai)
            sudo ./scripts/capture_session.sh "${opts[@]}" \
                --model-requested default --auth-mode chatgpt_subscription \
                --telemetry-disabled true --autoupdate-disabled true \
                -- codex exec -s workspace-write \
                   -c 'sandbox_workspace_write.network_access=true' \
                   --skip-git-repo-check "$task_prompt"
            ;;
        anthropic)
            sudo ./scripts/capture_session.sh "${opts[@]}" \
                --model-requested default --auth-mode oauth_subscription \
                -- claude -p "$task_prompt" --allowedTools 'Read,Write,Edit,Bash'
            ;;
        opencode-go)
            sudo ./scripts/capture_session.sh "${opts[@]}" \
                --model-requested default --auth-mode api_key --plan opencode-go \
                --standalone true -- opencode run --standalone --auto "$task_prompt"
            ;;
        deepseek-direct)
            local model="deepseek/deepseek-flash"
            sudo ./scripts/capture_session.sh "${opts[@]}" \
                --model-requested "$model" --auth-mode api_key --plan deepseek-direct --standalone true \
                -- opencode run --standalone --auto --model "$model" "$task_prompt"
            ;;
        *) printf 'Proveedor desconocido: %s\n' "$provider" >&2; return 2 ;;
    esac
}

start_control() {
    local control="$1" label="$2" seconds="$3"
    sudo -v || return
    control_dir="$(mktemp -d "data/raw/controls/$(date -u +%Y%m%dT%H%M%SZ)-$control-XXXXXX")" || return
    control_started="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    control_label="$label"
    control_id="$control"
    sudo timeout --signal=INT "$seconds" tcpdump -ni veth-h-s01 -s 0 \
        --time-stamp-precision=nano -w "$PWD/$control_dir/session.pcap" \
        >"$control_dir/tcpdump.stdout" 2>"$control_dir/tcpdump.log" &
    control_pid=$!
    sleep 1
    kill -0 "$control_pid"
}

finish_control() {
    local status=0 digest
    wait "$control_pid" || status=$?
    [[ "$status" == 0 || "$status" == 124 ]] || return "$status"
    sudo setfacl -m u:kali:r-- "$control_dir/session.pcap" || return
    digest="$(sha256sum "$control_dir/session.pcap")" || return
    printf 'control_id\tlabel\tstarted_utc\tended_utc\tpcap_sha256\tmethod\tagent_client\n' \
        >"$control_dir/control.tsv"
    printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\n' "$control_id" "$control_label" \
        "$control_started" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "${digest%% *}" "$1" "${control_client:-}" \
        >>"$control_dir/control.tsv"
    sudo setfacl -m u:kali:rx data/raw/controls "$control_dir" || return
    sudo setfacl -m u:kali:r-- "$control_dir/control.tsv" "$control_dir/tcpdump.log"
}


review_lot() {
    .venv/bin/python scripts/_dataset_review.py review "$1" "$2" "${routes[@]}"
}

fixture_health() {
    sudo ./scripts/lab_session.sh exec s01 -- \
        curl -fsS --max-time 3 http://10.203.1.1:8080/health >/dev/null 2>&1
}

start_fixture() {
    local attempt
    if fixture_health; then
        printf 'Fixture ya activo en 10.203.1.1:8080: se reutiliza sin relanzarlo.\n' >&2
        fixture_pid=""
        return 0
    fi
    if ! ip netns list | grep -q '^aigate-s01'; then
        printf 'No existe el namespace aigate-s01. Levanta el laboratorio:\n' >&2
        printf '  sudo ./scripts/lab_session.sh up s01 1\n' >&2
        return 1
    fi
    .venv/bin/python fixtures/fixture_server.py --host 10.203.1.1 --port 8080 &
    fixture_pid=$!
    trap 'kill "$fixture_pid" 2>/dev/null || true' EXIT
    for attempt in 1 2 3 4 5 6 7 8 9 10; do
        if fixture_health; then
            printf 'Fixture levantado por el script (pid %s).\n' "$fixture_pid" >&2
            return 0
        fi
        sleep 0.5
    done
    printf 'El fixture no respondió en 10.203.1.1:8080 tras 5 s.\n' >&2
    printf 'Revisa que el namespace tenga ruta a 10.203.1.1 y que el puerto 8080 esté libre.\n' >&2
    return 1
}

capture_lot() (
    local family="$1" repetition="$2" provider
    [[ "$repetition" =~ ^[1-9]$ ]] && known_family "$family" || { usage >&2; return 2; }
    if [[ "$family" == F2 ]]; then
        local baseline=0
        .venv/bin/python -B -m pytest -q -p no:cacheprovider             fixtures/workspace/test_buggy_stats.py || baseline=$?
        [[ "$baseline" == 1 ]] || { echo 'El fixture F2 debe fallar antes de la captura.' >&2; return 1; }
    elif [[ "$family" == F3 ]]; then
        start_fixture || { printf 'F3 necesita el fixture local; abortando el lote.\n' >&2; return 1; }
    fi
    for provider in "${routes[@]}"; do
        capture_positive "$provider" "$family" "$repetition"
    done
)

fixture_control() {
    local url=http://10.203.1.1:8080/data
    local fixture_python='from urllib.request import urlopen; print(urlopen("http://10.203.1.1:8080/data", timeout=5).read().decode())'
    sudo ./scripts/lab_session.sh exec s01 -- bash -ec             'curl -fsS --max-time 5 "$1"; python3 -c "$2"' fixture "$url" "$fixture_python"
}

control() (
    local id="$1" client="${2:-}" method status=0 control_client=""
    mkdir -p -m 0700 data/raw/controls
    case "$id" in
        N-01)
            start_control "$id" BACKGROUND_NOISE 300
            method='namespace en reposo'
            ;;
        N-02)
            start_control "$id" NON_AGENT_REFERENCE_SESSION 120
            sudo ./scripts/lab_session.sh exec s01 -- bash -ec '
                for host in chatgpt.com api.anthropic.com opencode.ai api.deepseek.com; do
                    dig @1.1.1.1 "$host" A +time=2 +tries=1
                done
            ' || status=$?
            method='consultas DNS con dig'
            ;;
        N-03)
            start_control "$id" NON_AGENT_REFERENCE_SESSION 180
            sudo ./scripts/lab_session.sh exec s01 -- bash -ec '
                for host in chatgpt.com api.anthropic.com opencode.ai api.deepseek.com; do
                    timeout 10 openssl s_client -connect "$host:443" -servername "$host" -brief </dev/null
                done
            ' || status=$?
            method='negociación TLS con openssl; DNS auxiliar'
            ;;
        N-04)
            start_fixture || { printf 'N-04 necesita el fixture local; control abortado.\n' >&2; return 1; }
            start_control "$id" AUTOMATION_NON_AI 300
            fixture_control "$id" || status=$?
            method='curl y Python sobre fixture local'
            ;;
        N-05)
            # HUMAN_REFERENCE no se automatiza: el script solo abre y cierra la
            # ventana de captura. La actividad la realiza el operador a mano.
            start_fixture || { printf 'N-05 usa el fixture local; control abortado.\n' >&2; return 1; }
            printf '%s\n' \
                'N-05 mide actividad HUMANA y no se ejecuta desde este script.' \
                'La captura ya está abierta. En otra terminal, trabaja manualmente:' \
                '  sudo ./scripts/lab_session.sh exec s01 -- bash' \
                'Dentro del namespace, escribe tú mismo las consultas y peticiones' \
                '(por ejemplo curl al fixture 10.203.1.1:8080, dig, openssl s_client).' \
                'No lances scripts: el tráfico debe ser tuyo, no automatizado.' >&2
            start_control "$id" HUMAN_REFERENCE 300
            method='actividad manual del operador dentro del namespace'
            ;;
        N-06)
            printf 'N-06: %s en reposo. Deja el cliente abierto sin introducir un prompt.\n' "$client"
            control_client="$client"
            start_control "$id" CLIENT_RUNTIME_IDLE 600
            sudo ./scripts/lab_session.sh exec s01 -- \
                timeout --signal=INT 590 "$client" || status=$?
            [[ "$status" != 124 ]] || status=0
            method="$client abierto en terminal sin introducir un prompt"
            ;;
        N-06-manual)
            # Variante manual: el operador deja el cliente en reposo con la ruta
            # que quiera medir (por ejemplo OpenCode con la API directa de
            # DeepSeek seleccionada en el TUI). El script solo abre y cierra.
            printf '%s\n' \
                "N-06 manual: $client. No lances tareas; solo deja el cliente abierto." \
                'En otra terminal, ábrelo dentro del namespace y no escribas ningún prompt:' \
                "  sudo ./scripts/lab_session.sh exec s01 -- $client" >&2
            control_client="$client"
            start_control "$id" CLIENT_RUNTIME_IDLE 600
            # El id canónico es N-06; la variante vive en el método y en el nombre del directorio.
            control_id="N-06"
            method="$client en reposo, ruta seleccionada a mano por el operador"
            ;;
        N-07)
            start_fixture || { printf 'N-07 compara contra el fixture local; control abortado.\n' >&2; return 1; }
            start_control "$id" BACKGROUND_NOISE 300
            sudo ./scripts/lab_session.sh exec s01 -- bash -ec '
                scratch="$(mktemp -d)"
                trap '\''rm -rf -- "$scratch"'\'' EXIT
                cd "$scratch"
                timeout 60 apt-get download hello
            ' || status=$?
            method='descarga de paquete con apt-get'
            ;;
        *) usage >&2; return 2 ;;
    esac
    if (( status != 0 )); then
        wait "$control_pid" || true
        printf 'Control fallido (%s), capturado como diagnóstico en %s\n' "$status" "$control_dir" >&2
        return "$status"
    fi
    finish_control "$method"
    printf 'Control guardado en %s\n' "$control_dir"
)

capture_matrix() {
    local family repetition
    for family in "${families[@]}"; do
        for repetition in 1 2 3; do
            if [[ "$1" == remaining && "$family:$repetition" == F1:1 ]]; then
                continue
            fi
            capture_lot "$family" "$repetition"
            review_lot "$family" "$repetition"
        done
    done
}

case "${1:---help}" in
    capture|review)
        if [[ "$1" == capture && $# == 2 && "$2" == all ]]; then
            capture_matrix all
        else
            [[ $# == 3 && "$3" =~ ^[1-9]$ ]] && known_family "$2" || { usage >&2; exit 2; }
            if [[ "$1" == capture ]]; then capture_lot "$2" "$3"; else review_lot "$2" "$3"; fi
        fi
        ;;
    remaining)
        [[ $# == 1 ]] || { usage >&2; exit 2; }
        capture_matrix remaining
        ;;
    pilot)
        [[ $# == 2 ]] || { usage >&2; exit 2; }
        capture_positive "$2" F2 1 pilot
        ;;
    accept)
        [[ $# -ge 2 && $# -le 3 ]] || { usage >&2; exit 2; }
        if [[ "$2" == all && $# == 2 ]]; then
            .venv/bin/python scripts/_dataset_review.py accept-matrix all "${#routes[@]}" \
                "${routes[@]}" "${families[@]}"
        elif known_family "$2"; then
            [[ ${3:-all} =~ ^(all|[1-9])$ ]] || { usage >&2; exit 2; }
            .venv/bin/python scripts/_dataset_review.py accept-matrix "${3:-all}" "${#routes[@]}" \
                "${routes[@]}" "$2"
        else
            [[ $# == 2 && ! "$2" =~ ^(all|F[0-9]+)$ ]] || { usage >&2; exit 2; }
            .venv/bin/python scripts/_dataset_review.py accept "$2"
        fi
        ;;
    controls)
        if [[ ${2:-} == N-06-manual ]]; then
            [[ $# == 3 && -n "$3" ]] || { usage >&2; exit 2; }
            control N-06-manual "$3"
            exit $?
        fi
        if [[ ${2:-} == N-06 ]]; then
            [[ $# -le 3 && ${3:-codex} =~ ^(codex|claude|opencode)$ ]] || { usage >&2; exit 2; }
            clients=(codex claude opencode)
            if [[ $# == 3 ]]; then
                clients=("$3")
            fi
            for client in "${clients[@]}"; do
                control N-06 "$client"
            done
        else
            [[ $# == 2 ]] || { usage >&2; exit 2; }
            control "$2"
        fi
        ;;
    inventory)
        [[ $# == 1 ]] || { usage >&2; exit 2; }
        .venv/bin/python scripts/_dataset_review.py inventory
        ;;
    -h|--help) usage ;;
    *) usage >&2; exit 2 ;;
esac
