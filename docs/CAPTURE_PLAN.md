# CAPTURE PLAN — ampliación de la Entrega 3

> **Ejecutado el 2026-12-01.** Resultado: 24 positivos nuevos (repeticiones 4 y 5) y 22 controles
> nuevos, con 88 sesiones aceptadas y 1.341 flujos. Dos capturas de `N-01` salieron con cero paquetes
> y quedaron excluidas con `no_traffic_captured`. Las cifras vigentes están en
> [`DATASET_CARD.md`](DATASET_CARD.md); este documento se conserva como registro del procedimiento,
> con los comandos reales de `scripts/dataset.sh` y `scripts/capture_session.sh`.

---

## 1. Objetivo y punto de partida

| Población | Ahora | Objetivo | Nuevas |
|---|---:|---:|---:|
| Positivos: 4 rutas × 3 escenarios × **5 repeticiones** | 36 (r1–r3) | 60 | **24** (r4, r5) |
| `N-01` ruido base | 1 | 3 | 2 |
| `N-02` DNS | 1 | 3 | 2 |
| `N-03` TLS | 1 | 3 | 2 |
| `N-04` automatización no-IA | 1 | 4 | 3 |
| `N-05` humano real | 1 (no válida) | 4 | 4 |
| `N-06` cliente en reposo, 2 por ruta | 3 | 8 | 5 |
| `N-07` gestor de paquetes | 0 | 3 | 3 |
| **Total negativo** | 8 | 29 | **21** |

**Por qué estas y no otras:**

- El desbalance actual (36 vs 8) deja 2–3 sesiones negativas en un test agrupado; con 29 negativas el
  test agrupado es defendible.
- `N-06` es el control más valioso del diseño y estaba con una sesión por cliente: se pasa a dos por
  ruta, incluida la de API directa, que no estaba cubierta.
- `N-05` actual se generó con `curl` y Python accionados por el operador; su etiqueta no está
  respaldada. Se re-captura de verdad, cuatro veces.
- `N-07` estaba diseñado y nunca ejecutado: aporta ruido realista de gestor de paquetes.
- Los pilotos no se rehacen: r4 y r5 los sustituyen como muestra principal.

**Coste económico:** el usuario confirmó uso sin límites de los tres clientes. Aun así, las
repeticiones nuevas consumen cuota real; `INCLUDE_DEEPSEEK_DIRECT=0` limita a tres rutas si hiciera
falta.

**Tiempo estimado** (casi todo esperando): positivos 30–50 min; negativos ≈120 min; total ≈2,5–3 h.

---

## 2. Preparación

```bash
cd /home/kali/Development/Firewall/AI-Gate
source .venv/bin/activate
make check                                   # debe dar 107 passed
sudo ./scripts/lab_session.sh up s01 1       # el laboratorio queda arriba durante TODO el plan
sudo ./scripts/lab_session.sh status s01     # esperado: netns, veth-h-s01, veth-n-s01, dns, ipv6=1
```

Si un cliente pide autenticación, se hace **antes** de capturar y fuera de la ventana. No se pegan
tokens en la conversación.

---

## 3. Positivos: repeticiones 4 y 5

Cada `capture` ejecuta las cuatro rutas de un lote (`openai`, `anthropic`, `opencode-go`,
`deepseek-direct`). F1 y F2 comprueban su fixture; F3 levanta el servidor local.

```bash
./scripts/dataset.sh capture F1 4
./scripts/dataset.sh capture F2 4
./scripts/dataset.sh capture F3 4
./scripts/dataset.sh capture F1 5
./scripts/dataset.sh capture F2 5
./scripts/dataset.sh capture F3 5
```

Revisión (Zeek + comprobación de la tarea) y aceptación de cada lote:

```bash
for f in F1 F2 F3; do ./scripts/dataset.sh review "$f" 4; done
for f in F1 F2 F3; do ./scripts/dataset.sh review "$f" 5; done
for f in F1 F2 F3; do ./scripts/dataset.sh accept "$f" 4; done
for f in F1 F2 F3; do ./scripts/dataset.sh accept "$f" 5; done
```

Qué valida `review`: F1 exige cinco viñetas y `input.txt` intacto; F2 exige que el test del fixture
falle antes y pase después; F3 exige HTTP a `/data` y la media esperada. Qué valida `accept`: que el
manifiesto sea `main`, con `exit_code 0`, sin timeout y sin datos de credenciales.

---

## 4. Controles negativos

Todos requieren el laboratorio de la §2 arriba. Cada ejecución crea un directorio nuevo en
`data/raw/controls/` con `session.pcap`, `tcpdump.log` y `control.tsv`.

**El fixture se comprueba solo.** Antes de capturar `N-04`, `N-05`, `N-07` y los lotes `F3`, el script
lanza `curl -fsS http://10.203.1.1:8080/health` desde el namespace:

- si responde, **reutiliza** el fixture que ya estuviera activo y no lo relanza;
- si no responde y el namespace existe, **lo levanta** y reintenta hasta 5 s;
- si no responde y no hay namespace `aigate-s01`, aborta sin capturar e indica el comando para
  levantar el laboratorio.

`N-06` queda fuera a propósito: mide telemetría del cliente y no debe depender del fixture.

### 4.1. Ruido, DNS, TLS y automatización

```bash
sudo ./scripts/dataset.sh controls N-01    # 5 min, ×2
sudo ./scripts/dataset.sh controls N-02    # 2 min, ×2
sudo ./scripts/dataset.sh controls N-03    # 3 min, ×2
sudo ./scripts/dataset.sh controls N-04    # 5 min, ×3
sudo ./scripts/dataset.sh controls N-07    # 5 min, ×3
```

### 4.2. `N-05` — humano real (×4)

El script **abre y cierra** la ventana; no ejecuta peticiones. Durante los 5 minutos, en otra
terminal, el operador trabaja a mano dentro del namespace:

```bash
sudo ./scripts/dataset.sh controls N-05
# en otra terminal:
sudo ./scripts/lab_session.sh exec s01 -- bash
# dentro: escribe tú mismo las órdenes, sin scripts ni bucles
curl -sS http://10.203.1.1:8080/data       # requiere el fixture levantado
dig api.deepseek.com A
openssl s_client -connect api.anthropic.com:443 -servername api.anthropic.com -brief </dev/null
```

### 4.3. `N-06` — cliente en reposo (2 por ruta)

```bash
sudo ./scripts/dataset.sh controls N-06 codex      # ×1 ó ×2 (ya hay 1)
sudo ./scripts/dataset.sh controls N-06 claude     # ×1 ó ×2 (ya hay 1)
sudo ./scripts/dataset.sh controls N-06 opencode   # ruta Go, ×1 ó ×2 (ya hay 1)
sudo ./scripts/dataset.sh controls N-06-manual opencode   # ×2, ruta directa, ventana manual
```

`N-06-manual` no lanza tareas: abre 600 s de captura e indica que abras el cliente dentro del
namespace y **selecciones la ruta a mano** (OpenCode con `deepseek/deepseek-flash`) sin escribir
ningún prompt. Así la condición «idle en API directa» queda medida sin inventar variables de entorno
que el cliente no documenta.

---

## 5. Incorporación al dataset

```bash
.venv/bin/python scripts/sanitize_dataset.py all
```

Qué hace, en orden: migra los manifiestos v1 nuevos a `data/manifests/v2`, genera los manifiestos v2
de los controles desde `control.tsv`, **materializa** los logs Zeek que falten, rellena `logs_sha256`
y `flow_provenance_counts`, regenera el inventario y verifica los hashes.

Comprobación final:

```bash
.venv/bin/python scripts/sanitize_dataset.py verify
awk -F'\t' 'NR>1{print $2}' data/processed/dataset_sessions.tsv | sort | uniq -c
sudo ./scripts/lab_session.sh down s01
ip netns list; sysctl net.ipv4.ip_forward; sudo nft list tables   # sin ns, 0, sin tabla
```

Esperado: `verify` con 0 fallos; 60 sesiones `AGENT_ASSOCIATED_SESSION` y 29 de control; sin
namespace, `ip_forward=0` y sin tabla `aigate_lab`.

---

## 6. Si algo falla

| Síntoma | Causa probable | Qué hacer |
|---|---|---|
| `Faltan capturas exitosas de F1 r4` | Alguna ruta falló al capturar | Repetir solo esa ruta con `capture_positive` o repetir el lote completo |
| `Zeek no generó conn.log` | PCAP vacío o cliente sin tráfico | Revisar `tcpdump.log`; la sesión queda como diagnóstico |
| `Control fallido` | Comando del control devolvió error | El directorio se conserva; revisar `tcpdump.log` |
| `backfill` con `IntegrityError` | Falta materializar | `sanitize_dataset.py materialize` y repetir |
| `El SHA-256 del control no coincide` | PCAP modificado | No continuar: investigar antes de aceptar |

---

## 7. Qué **no** se hace en este plan

- No se re-capturan los 36 positivos de r1–r3: son válidos y están aceptados.
- No se duplican sesiones ni flujos para «equilibrar» nada.
- No se añaden escenarios nuevos: el diseño factorial se mantiene.
- No se toca ISCXVPN2016: entra después, con este mismo pipeline.
- No se entrena ningún modelo: sigue siendo Entrega 5.
