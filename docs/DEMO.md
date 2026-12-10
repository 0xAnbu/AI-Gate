# DEMO — Demostración de extremo a extremo reproducible

> Código: `scripts/demo_walkthrough.py`. Pruebas: `tests/integration/test_demo_walkthrough.py`. Contratos que
> consume: `docs/DATA_CAPTURE.md` (manifiesto v1/v2), `docs/DATA_PROCESS.md` (Zeek y features),
> `docs/FEATURES.md` (once features), `docs/POLICY.md` (eventos, MONITOR/SIMULATE),
> `docs/DASHBOARD.md` (fuentes de la consola).

## 1. Qué es y qué no es

`prepare` ejecuta la cadena completa **desde una captura de red real** hecha en el propio host, sin
privilegios y sin red externa:

```text
tcpdump real (par veth en un namespace de usuario+red)
    → Zeek 9 (`zeek -C -r … local`)
    → manifiesto v2 + inventario (dataset_sessions.tsv)
    → once features (aigate.features)
    → inferencia ML opcional (solo si hay bundle instalado)
    → eventos (fichero JSON) → MONITOR/SIMULATE (aigate.policy)
    → copia en la bandeja de fuentes de la consola
```

Lo que **sí** verifica:

- que el PCAP resultante lo escribió `tcpdump` desde una interfaz real (`tcpdump -r` lo relee);
- que Zeek procesa ese PCAP y produce `conn.log`, `http.log` y `ssl.log` con los flujos del
  laboratorio;
- que el manifiesto v2 valida contra el esquema versionado y que el inventario alimenta el
  pipeline de features con las once columnas y `groups = session_id`;
- que los eventos derivados del replay son válidos, conservan las features y que
  `aigate.policy.api.load_source(events_path=…)`, `run_monitor` y `run_simulate` funcionan sobre
  ellos;
- que la consola lista los eventos por su mecanismo real (bandeja `var/console/uploads`).

Lo que **no** verifica, y hay que decirlo al presentarlo:

- **No es tráfico de agente LLM.** Los clientes son `curl` convencionales contra
  `fixtures/fixture_server.py`; la etiqueta del inventario es `AUTOMATION_NON_AI`, el
  `capture_kind` es `control` y la procedencia de la demo es `LAB_DEMO`. No se etiqueta como
  `AGENT_ASSOCIATED_SESSION` ni se presenta como comportamiento de un modelo.
- **No usa el corpus privado** (`data/processed/`, `data/manifests/v2/`, `models/` no se escriben).
- **No prueba conectividad real hacia proveedores**: los nombres `demo-api.lab.invalid` y
  `demo-blocked.lab.invalid` son de documentación (`.invalid`, RFC 2606) y resuelven al fixture
  local con `curl --resolve`, sin DNS.
- **No demuestra enforcement**: MONITOR/SIMULATE son análisis; el efecto en la red lo
  acredita el laboratorio de red.
- **No entrena ningún modelo.** Si `models/flow-classifier` existe y es compatible, solo infiere;
  si no, la demo sigue siendo correcta con `ml: absent`.

### Distinción de orígenes

| Origen | Qué es | Cómo se reconoce |
|---|---|---|
| **FIXTURE** | JSON escrito a mano (`fixtures/policy/events-*.json`) | no hay PCAP, `origin.kind = synthetic` |
| **LAB_DEMO** (este documento) | captura real de `curl` contra el fixture local | hay PCAP + `provenance-lab-demo.json`; `scope.provenance = historical`, `category = TOOL_LOCAL` |
| **Corpus privado** | sesiones de agente grabadas y aceptadas | PCAP en `data/raw/…`, manifiesto en `data/manifests/v2/`, no se publica |

## 2. Requisitos

| Requisito | Comprobación |
|---|---|
| Linux con namespaces de usuario habilitados | `cat /proc/sys/user/max_user_namespaces` > 0 y `/proc/sys/kernel/unprivileged_userns_clone` = 1 |
| `unshare`, `ip`, `nsenter` | util-linux / iproute2 |
| `tcpdump` | con `-Z root` dentro del namespace (no hace falta `sudo` ni capabilities en el host) |
| `zeek` (probado con 9.0.1) | se invoca como `zeek -C -r <pcap> local` |
| `editcap`, `capinfos` | wireshark-common (conversión PCAPNG y comprobación) |
| `openssl`, `curl` | certificado efímero autofirmado y clientes del laboratorio |
| Python 3.14 con el entorno del repositorio (`.venv`) | el script reutiliza `aigate.capture/features/policy`; el proceso hijo dentro del namespace solo necesita la stdlib |

En este host se ha verificado con: Zeek 9.0.1, tcpdump 4.99.6, `unshare` de util-linux 2.42.4,
Wireshark 4.6.6 (`editcap`/`capinfos`), OpenSSL 3.6.5 y curl 8.22.0, como usuario **sin
privilegios** (`uid` ordinario, sin `sudo`).

Si falta algo, `prepare` falla con un mensaje accionable por `stderr` y código ≠ 0; los tests de
integración se **saltan** en lugar de dar un verde falso.

## 3. Uso

```bash
python scripts/demo_walkthrough.py prepare              # captura, procesa y verifica (idempotente)
python scripts/demo_walkthrough.py prepare --force      # vuelve a capturar aunque ya esté hecha
python scripts/demo_walkthrough.py clean                # borra solo lo que creó la demo
python scripts/demo_walkthrough.py prepare --out /tmp/demo-lab
```

`prepare` es idempotente: si `var/demo/state.json` existe, el PCAP conserva el SHA-256 registrado y
los eventos se recargan, **no vuelve a capturar** ni duplica nada (segunda ejecución ≈ 1 s). Si algo
está incompleto o manipulado, reconstruye la demo en un directorio temporal y lo publica de una vez
(`rename`), sin dejar restos.

`clean` borra `var/demo/` (o el `--out` indicado), los directorios temporales propios y **la copia
que la demo publicó en la bandeja de la consola** (identificada en `state.json` y solo si su nombre
sigue siendo el hash de su contenido). Nunca toca otras fuentes ni otros ficheros de la consola.

## 4. Formato de salida

La **única** línea de `stdout` es un JSON con estas claves (el progreso va a `stderr`); el código de
salida es 0 solo si `ok` es `true`:

```json
{"ok": true, "events": 4, "pcap": "…/var/demo/capture/session.pcap",
 "pcap_sha256": "…", "manifest": "…/var/demo/manifests/lab-demo-http-tls.yaml",
 "sessions": 1, "flows": 4, "features": true, "ml": "ok",
 "out": "…/var/demo", "provenance": "LAB_DEMO"}
```

| Clave | Significado |
|---|---|
| `ok` | la cadena completa terminó y se verificó |
| `events` | eventos escritos (uno por flujo de `conn.log`) |
| `pcap`, `pcap_sha256` | captura real y su huella |
| `manifest` | manifiesto v2 validado |
| `sessions`, `flows` | sesiones aceptadas y conexiones de `conn.log` |
| `features` | se extrajeron las once features para todos los flujos |
| `ml` | `ok` (inferencia hecha), `absent` (sin bundle) o `incompatible` (bundle no utilizable) |
| `out`, `provenance` | directorio de la demo y procedencia explícita `LAB_DEMO` |

## 5. Artefactos

Todo cae bajo `--out` (por defecto `var/demo/`, ignorado por git: `var/` está en `.gitignore`):

| Ruta | Contenido |
|---|---|
| `capture/session.pcap` | captura real (`tcpdump`) |
| `capture/session.pcapng` | la misma captura convertida con `editcap -F pcapng`, reprocesada con Zeek para demostrar la equivalencia |
| `capture/provenance-lab-demo.json` | procedencia `LAB_DEMO`: comandos ejecutados, versiones, kernel, timestamps y SHA-256 |
| `capture/lab-result.json`, `capture/lab.log` | qué se ejecutó dentro del namespace y su salida |
| `capture/tls-cert.pem` | certificado autofirmado efímero (la clave se descarta) |
| `manifests/lab-demo-http-tls.yaml` | manifiesto v2 (`capture_kind: control`, `label: AUTOMATION_NON_AI`, `publishable: false`) |
| `processed/lab-demo-http-tls/zeek/` | logs de Zeek |
| `dataset_sessions.tsv` | inventario del dataset (mismo contrato que `data/processed/dataset_sessions.tsv`) |
| `events/events-demo-lab.json` | eventos (fichero con `provenance: LAB_DEMO` y las features por evento) |
| `policy/` | almacén de revisiones de la demo: `r0001` (línea base) y `r0002` (bloqueo añadido) |
| `report.json` | informe verificable: captura, escenarios, features, ML, MONITOR/SIMULATE y comandos |
| `state.json` | estado para la idempotencia y para `clean` |

La copia que consume la consola queda en `var/console/uploads/<hash16>.json` (mismo fichero de
eventos, nombrado por contenido por el mecanismo existente de subidas). En la consola aparece como
**“Fichero cargado · <hash16>.json”**, con el chip **`LAB_DEMO · LABORATORIO`** en la barra superior
y la procedencia en «Fuente y modo», y se puede cargar, monitorizar y simular como cualquier otra
fuente.

### Ver la demo en la consola

```bash
python scripts/demo_walkthrough.py prepare
AIGATE_POLICY_STORE="$PWD/var/demo/policy" make dashboard      # http://127.0.0.1:8501
```

Con ese almacén, la pestaña **Reglas** muestra las dos revisiones de la demo y la pestaña
**Tráfico** ofrece la fuente cargada por la demo. Comprobado con el código de la consola
(`services.load_traffic` → `services.monitor` → `services.simulate`): 4 eventos, MONITOR
`{ALLOW: 3, BLOCK: 1}` en `r0002` y SIMULATE `r0001 → borrador` con una transición `ALLOW→BLOCK`.
Sin `AIGATE_POLICY_STORE` la consola usa `var/policy` (el almacén del operador) y las decisiones
dependen de las reglas que haya allí; el fichero de la demo se lista y se carga igualmente.

## 6. Escenarios del laboratorio

| Escenario | Cliente | Destino observado | Espera |
|---|---|---|---|
| `http-health` | `curl` | `http://demo-api.lab.invalid:8080/health` (Host) | ALLOW |
| `http-data` | `curl` | `http://demo-api.lab.invalid:8080/data` (Host) | ALLOW |
| `tls-allowed` | `curl -k` | SNI `demo-api.lab.invalid:8443` | ALLOW |
| `tls-blocked` | `curl -k` | SNI `demo-blocked.lab.invalid:8443` | BLOCK |

El servidor es `fixtures/fixture_server.py` (mismo payload determinista que usa el resto del
proyecto) servido en claro y con TLS (certificado efímero con dos SAN). Las reglas de la revisión de
demo son honestas con lo observado: whitelist por nombre exacto para el endpoint de demo y blacklist
por nombre exacto para el de prueba, ambas con ámbito `agent:lab-demo`, que es el punto de
observación registrado en el manifiesto. `SIMULATE r0001 → r0002` muestra exactamente la transición
`ALLOW→BLOCK` de los eventos cuyo SNI es el bloqueado, y recuerda en `limitations` que nftables no
ve el SNI.

## 7. Limitaciones conocidas

- **Sin DNS.** No hay resolutor en el namespace (no se permite red externa), así que los clientes usan
  `curl --resolve`; `dns.log` no existe y la columna `dns` del inventario queda a 0. Un dominio
  inexistente que necesite DNS no se puede demostrar aquí.
- **Checksums ignorados (`zeek -C`).** El veth hace offload de checksums, como en el laboratorio real
  del proyecto (`docs/DATA_PROCESS.md` §2): los paquetes capturados llevan checksums incompletos y
  Zeek los descartaría. Es la misma invocación que usa el pipeline del dataset.
- **El PCAP no es idéntico entre capturas.** Los timestamps y los puertos efímeros cambian; la
  estructura de flujos, los nombres observados y las decisiones no. La idempotencia se apoya en
  `state.json` + SHA-256, no en bytes reproducibles bit a bit.
- **`ml` depende del host.** Con `models/flow-classifier` instalado y compatible la inferencia se
  ejecuta (`ml: ok`); sin él la demo es válida con `ml: absent`, y un bundle de otro contrato da
  `incompatible`. Nunca se entrena ni se escribe nada en `models/`.
- **Una sola sesión de laboratorio con cuatro flujos.** No es una sesión de agente: sirve para
  demostrar la cadena, no para medir la calidad del clasificador.
- **No sustituye a la captura del corpus.** Las sesiones de agente se graban con
  `scripts/lab_session.sh` y se revisan con `scripts/sanitize_dataset.py`; la demo no escribe en
  `data/` ni `models/`.

## 8. Verificación reproducible

```bash
.venv/bin/python scripts/demo_walkthrough.py prepare            # exit 0 + línea JSON
.venv/bin/python scripts/demo_walkthrough.py prepare            # idempotente, sin recapturar
.venv/bin/python scripts/demo_walkthrough.py clean              # solo lo propio
.venv/bin/python -m pytest -q tests/integration        # cadena completa en verde
.venv/bin/ruff check scripts/demo_walkthrough.py tests/integration
```

Los tests comprueban además que el PCAP se relee con `tcpdump`, que el inventario y el manifiesto
validan con el código existente, que los eventos tienen ámbito `historical` y once features, que
`MONITOR` distingue ALLOW y BLOCK, que `SIMULATE` produce una transición y que `clean` no toca
ficheros ajenos.
