# Validación — E9

Qué está demostrado, con qué evidencia, qué sigue pendiente y cuándo dejan de valer las
garantías. Cada fila distingue **procedencia**: unitario, fixture, captura real, corpus
privado, navegador, kernel real, helper instalado, checkout limpio, CI.

## 1. Capacidades demostradas en este ciclo

| Capacidad | Evidencia | Resultado |
|---|---|---|
| La consola instala y arranca con un único comando, como usuario ordinario y en loopback | `bash scripts/linux-launcher.sh` en un `git clone` local sin `.venv` ni `var/`; `curl` a `/` y `/api/v1/system/health` | `200`/`200`; segunda ejecución reutiliza `.venv` y no duplica procesos (1 `aigate.api`) |
| La demo pública parte de una captura real y llega a la consola | `python scripts/demo_walkthrough.py prepare`: `tcpdump` sobre veth en `unshare -rnm` (52–54 paquetes) → `zeek -C` → manifiesto v2 + inventario → 11 features → eventos E6 → carga en la consola | `{"ok": true, "events": 4, "sessions": 1, "flows": 4, "features": true, "ml": "ok"}`; segunda ejecución «demo reutilizada» sin recapturar (`docs/DEMO.md`) |
| PCAPNG | `editcap -F pcapng` sobre la captura y reproceso con Zeek | 4 conexiones idénticas al PCAP (`docs/DEMO.md` §5) |
| La procedencia de laboratorio es visible en la consola | chip `LAB_DEMO · LABORATORIO` y campo «Procedencia» en «Fuente y modo»; documento `provenance.kind=LAB_DEMO` | `tests/unit/test_dashboard_execution.py::test_demo_source_renders_with_lab_chip`; captura `docs/evidence/e9/traffic.webp` |
| Identidad del contexto de ejecución por cgroups v2 | `docs/evidence/e9/cgroups-identity.sh` en kernel real (`unshare -rnm`, systemd 262) | dos scopes `VERIFIED` en el mismo namespace con miembros disjuntos; proceso ajeno fuera; `NOT_RUNNING` al terminar (`docs/evidence/e9/cgroups-identity.json`) |
| La consola muestra el contexto de ejecución sin privilegios | chip `CONTEXTO VERIFIED` + bloque «Contexto de ejecución» | captura `docs/evidence/e9/execution-context.webp`; `tests/unit/test_dashboard_execution.py` (9 pruebas) |
| Sin soporte de cgroups el producto no regresiona | `UNSUPPORTED`/`STALE` explícitos y vista operativa | `test_without_record_or_support_the_console_says_unsupported`, `test_record_without_support_is_stale_not_verified` |
| El corpus privado sigue íntegro (E9-C06) | `.venv/bin/python scripts/sanitize_dataset.py verify` | `Verificados 98 manifiestos v2, fallos: 0` |
| El enforcement existente no regresiona (CG13) | `unshare -rnm --fork .venv/bin/python scripts/userns_lab.py walkthrough` | `PASS 20/20`, kernel `7.1.5+kali-amd64`, `helper_version` `e4bb55d55e63d4c1` |
| El helper instalado corresponde al código (E9-C02) | `/etc/aigate/enforcer.version` y `HELPER_VERSION` del checkout | ambos `e4bb55d55e63d4c1`; `git_head` instalado `8aac275`, sin cambios en `nft.py`, `scope.py`, `helper.py` desde entonces |
| Errores del modelo con denominadores y por condición (E9-C.1) | `python scripts/model_error_report.py` sobre `models/flow-classifier/evaluation.json` | FP 29/88 (FPR 0,330), FN 5/271 (FNR 0,018), F1 0,940, ROC-AUC 0,963; ver §5 y `docs/evidence/e9/model-errors.json` |
| Estado documental sin contradicciones (E9-C01) | `README.md`, `docs/PROJECT_STATUS.md`, `docs/HANDOFF.md`, `docs/DECISIONS.md` (D-047–D-066) | CI de `4f54606` verde (run 47844257373); E8 y E9.1 dentro de E9; siguiente ciclo E10 |

## 2. Resultados actuales (ejecutados en este ciclo)

| Comando | Procedencia | Resultado |
|---|---|---|
| `.venv/bin/python -m pytest -q` | unitario | `make check` en verde (Ruff, formato y suite completa) |
| `.venv/bin/python -m pytest -q tests/integration` | integración con captura real | `5 passed` |
| `python scripts/demo_walkthrough.py prepare` (×2) y `clean` | captura real de laboratorio | JSON contractual, idempotencia y borrado solo de lo propio |
| `unshare -rnm --fork bash docs/evidence/e9/cgroups-identity.sh` | kernel real, sin sudo | CG01–CG05, CG09, CG10 en `PASS` |
| `unshare -rnm --fork .venv/bin/python scripts/userns_lab.py walkthrough` | kernel real, nft real | `PASS 20/20` |
| `bash scripts/linux-launcher.sh` en clon limpio | checkout limpio (host con dependencias de sistema) | consola `200` en loopback; segunda pasada idempotente |
| Chromium headless vía CDP contra la consola arrancada | navegador real | vista Tráfico renderizada, chip `CONTEXTO VERIFIED`, bloque de contexto abierto (`docs/evidence/e9/*.webp`) |
| `.venv/bin/python scripts/sanitize_dataset.py verify` | corpus privado (agregado) | 98 manifiestos, 0 fallos |

## 3. Resultados históricos (no re-ejecutados en E9)

Se conservan como **hechos históricos** del laboratorio privado, no como pruebas de este ciclo:
C01 (validación privilegiada del helper, 2026-12-07, helper `e4bb55d55e63d4c1`), recorrido E7.1
19/19, recorrido E8 20/20 con capturas en `docs/evidence/e8/`, y las 88 sesiones del corpus
(60 de agente, 28 controles, 1.341 flujos). La suite sintética (334 pruebas en E8) sí se ha
vuelto a ejecutar aquí.

## 4. Fallos encontrados y corregidos en E9

| Fallo | Cómo se detectó | Corrección |
|---|---|---|
| `systemd-run` corrompía el argv del agente: `$$` se convertía en `$` y `$VAR` se expandía al componer el `ExecStart` | la prueba real de cgroups no encontraba el PID auxiliar y el `exec` recibía `--` | `--expand-environment=no` obligatorio en `scope_command`, con comprobación de `systemd ≥ 254` y `UNSUPPORTED` accionable (D-062) |
| La comprobación del slice propio fallaba dentro de `unshare -r` (`getuid()` = 0 frente a `user-1001.slice`) | primera evidencia en namespace de usuario | `cgroup.real_uid()` lee `/proc/self/uid_map`; la autorización se hace contra el UID real |
| `argparse` compartía `dest` entre el subcomando y el comando posicional: el separador `--` llegaba al hijo | ejecución manual del CLI de lanzamiento | `dest="subcommand"` y retirada explícita del `--` de `REMAINDER` |
| `stop` devolvía error cuando `--collect` ya había retirado la unidad | cierre rápido de un agente | `stop` idempotente ante `not loaded` |
| Un proceso que muere antes de poder observarse producía una traza | `launch -- /bin/echo` | estado `NOT_RUNNING`/`UNAVAILABLE` con motivo, sin acreditar nada y deteniendo el scope propio |

Ninguno de estos defectos llegó a presentarse como capacidad verificada: las pruebas fallaron
primero y la corrección es de causa, no de mensaje.

## 5. Análisis de errores del modelo (E9-C.1)

`python scripts/model_error_report.py` (artefacto `evaluation.json` de E5, sin reentrenar ni
reajustar umbrales). Modelo seleccionado `random_forest/session`, umbral 0,5; test: 22 sesiones
y 359 flujos (271 positivos, 88 controles).

| Grupo | Condición | Tipo | Errores / flujos | Tasa |
|---|---|---|---|---|
| Control | N-02 | FP | 0 / 4 | 0,000 |
| Control | N-03 | FP | 4 / 8 | 0,500 |
| Control | N-04 | FP | 0 / 2 | 0,000 |
| Control | N-05 | FP | 3 / 22 | 0,136 |
| Control | N-06 | FP | 21 / 46 | 0,457 |
| Control | N-07 | FP | 1 / 6 | 0,167 |
| Agente | openai | FN | 3 / 131 | 0,023 |
| Agente | anthropic | FN | 0 / 91 | 0,000 |
| Agente | deepseek | FN | 2 / 49 | 0,041 |
| Ruta | direct_provider_api | FN | 3 / 222 | 0,013 |
| Ruta | direct_deepseek_api | FN | 2 / 27 | 0,074 |
| Ruta | opencode_go | FN | 0 / 22 | 0,000 |

Lectura honesta: los falsos positivos se concentran en **controles con cliente de IA inactivo**
(`CLIENT_RUNTIME_IDLE`, 21/46) y en la referencia humana (N-05, 3/22); los falsos negativos son
5 flujos en 22 sesiones y aparecen en las tres rutas. La concentración es alta (34 errores, 9 de
22 sesiones, top-3 con 73,5 %), así que la métrica global no describe a la sesión típica. Un
modelo así **no** justifica bloquear por sí solo: la política determinista decide y el ML solo
aporta una señal separada (clase «agent-like» con umbral explícito). No se atribuye causalidad a
ninguna feature por correlación, no se optimizó nada sobre test y no se presentan estos números
como evaluación independiente de un proveedor no visto (ver `docs/MODEL_CARD.md`).

## 6. Limitaciones experimentales (estado real)

1. **Cliente de IA real (bloque F): no validado.** El laboratorio en namespace de usuario no tenía
   egreso; desde **D-085** el laboratorio gestionado sí lo tiene (ruta por defecto, DNS propio, ICMP
   sin privilegios y NAT acotado), así que el bloqueo de infraestructura ha desaparecido: falta
   ejecutar el cliente real con credenciales y medir. Lo que sí está acreditado es el mecanismo con
   el fixture de laboratorio (`agent_probe.py` + hijo) y con procesos reales en cgroups.
2. **Instalación**: el clon limpio se validó en este host, que **ya tenía** `zeek`, `nft`, `ip`,
   `tcpdump` y acceso a PyPI. No se probó un sistema operativo limpio; la dependencia de sistema
   no resuelta se reporta con instrucción accionable.
3. **Navegador**: se verificó renderizado real en Chromium (CDP) y la interacción funcional de la
   consola con `AppTest` sobre la app real. La selección de la fuente de demo por clic automático
   no se automatizó; el resto del circuito (reglas → simulación → aplicar → verificar → rollback)
   se acreditó en E8 con clics reales y se ha vuelto a ejecutar aquí sin navegador (20/20).
4. **cgroups**: probado con procesos reales y descendientes; no con un cliente LLM. La
   enumeración es por consulta (`/proc/<pid>/cgroup`), no un rastreador de eventos: no detecta
   procesos de vida corta entre dos observaciones. La identidad **antes/durante/después de un
   recorrido completo de aplicación y rollback** no se ejecutó en una sola pasada: la identidad se
   acreditó en su propio ensayo (`docs/evidence/e9/cgroups-identity.sh`) y el enforcement se
   acreditó por separado (recorrido E8 20/20). Unirlos en un mismo ensayo queda para E10.
5. **Corpus**: la verificación es de integridad (98 manifiestos, 0 fallos) y agregada; no se
   recapturó nada.

## 7. Capacidades no implementadas (deliberadamente)

eBPF, BCC, bpftrace o libbpf; correlación eBPF–Zeek; atribución individual de flujos a procesos;
enforcement basado en cgroup o PID; selectores de política por cgroup/PID; proxy TLS, inspección
MCP o DLP; multiagente concurrente; administración remota o multiusuario; publicación definitiva
(E10). Nada de esto se deja como dependencia, servicio vacío ni API ficticia.

## 8. Condiciones bajo las que dejan de valer las garantías

* **Perímetro**: la regla nftables cubre el tráfico de **todo** proceso cuyo tráfico atraviese el
  namespace autorizado; no distingue procesos. Si otro proceso entra en ese namespace, recibe el
  mismo filtro.
* **Identidad de ejecución**: `VERIFIED` vale solo para el instante observado. Tras el final del
  proceso, un `rebind` de namespace, una recreación del cgroup o un PID reutilizado, el estado
  pasa a `NOT_RUNNING`/`MISMATCH`. Un agente que se mueva de cgroup por su cuenta sale del ámbito.
* **Demo pública**: acredita el pipeline desde una captura real de laboratorio; no es tráfico de
  agente LLM ni sustituye al corpus privado, y sus `ml` depende del bundle instalado.
* **Instalación**: la reproducibilidad vale para el host y versiones declaradas en el README; una
  distribución distinta puede necesitar paquetes con otro nombre.
* **Consola**: administración local por operador confiable; loopback, CORS y XSRF reducen
  superficie pero **no autentican** (D-058). El transporte `userns-lab` es solo de laboratorio.
* **Egress**: el egreso está habilitado desde **D-085**. El perímetro ya no es «sin NAT»: lo que
  garantiza el producto es que el namespace es la unidad de control y que nftables aplica la
  política a las conexiones nuevas que salen por `veth-n-e7`, no que el agente no pueda salir.
  Cualquier afirmación de aislamiento debe formularse en esos términos.

## 9. Instalación comprobada (E9.1)

```bash
bash scripts/linux-launcher.sh      # equivale a: make up
```

Desde un `git clone` local sin `.venv` ni `var/`: crea el entorno con las versiones fijadas,
instala el paquete, inicializa `var/policy` y `var/console`, prepara `var/demo` y sirve la consola
en `http://127.0.0.1:8501` como usuario ordinario (sin sudo, sin reglas de red). Comprobado:
`/` y `/api/v1/system/health` responden `200`; segunda ejecución idempotente (mismo estado, un solo
proceso); puerto ocupado y checkout no escribible dan error accionable. La preparación
privilegiada del laboratorio sigue siendo un paso aparte (D-047, `docs/HANDOFF.md`).

## 10. Atribución: tres cosas distintas que no se confunden

| Nivel | Qué afirma | Evidencia |
|---|---|---|
| Atribución al perímetro | El tráfico atravesó el namespace autorizado y nftables lo filtró | reglas instaladas + verificación de conectividad (E7/E8) |
| Pertenencia al cgroup | El proceso principal y sus descendientes están en el scope propio y en el namespace registrado, en el instante indicado | `docs/PROCESS_IDENTITY.md`, `docs/evidence/e9/cgroups-identity.json` |
| Atribución individual de conexiones | Qué proceso abrió qué flujo | **no implementada** (AIGate v2, eBPF) |

Ni la categoría de servicio, ni el SNI, ni el score ML, ni la pertenencia a un cgroup prueban por
sí solos que un flujo concreto lo originase un agente.
