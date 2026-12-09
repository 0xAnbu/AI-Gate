# Identidad del contexto de ejecución (cgroups v2) — E9

Documento de diseño y operación de la identificación de procesos que complementa al
aislamiento por **network namespace**. No lo sustituye: el perímetro de red y el mecanismo de
enforcement (nftables) siguen siendo los mismos.

```text
cgroups v2        → identidad del grupo de procesos (quién ejecuta)
network namespace → perímetro de red (por dónde sale y a quién filtra nftables)
Zeek              → observación de tráfico (qué viaja por ese perímetro)
ML de E5          → evidencia estadística complementaria
Motor de políticas → decisión determinista
nftables          → aplicación efectiva
consola única     → administración, observación y verificación
                    (`python -m aigate.api`: API `/api/v1` + SPA compilada, mismo origen)
```

## 1. Qué acredita y qué no

|Acredita|No acredita|
|---|---|
|Que el proceso principal registrado sigue siendo el mismo (PID + `start_time_ticks`)|\ldots{} que el ejecutable sea el esperado (no hay firma ni hash del binario)|
|Que pertenece a la unidad cgroup v2 propia de esa ejecución|Qué modelo o proveedor de IA está usando el proceso|
|Que el network namespace del proceso es el registrado|Que una conexión concreta la originase ese proceso: eso exige eBPF (AIGate v2)|
|Cuántos procesos comparten el scope en el instante observado|Que un proceso de vida corta no haya nacido y muerto entre dos observaciones|

Una regla nftables **no** se aplica «solo a ese proceso»: se aplica al perímetro (namespace)
que ese proceso comparte con quien esté dentro. Ver §7.

## 2. Mecanismo

`systemd-run --user --scope --collect --expand-environment=no --unit=aigate-<id>.scope -- …`

* **Un solo gestor por subárbol.** El gestor de usuario de systemd ya posee el subárbol del
  usuario; no se crea otro gestor ni se escribe directamente en rutas administradas por
  systemd (B.3).
* **Sin privilegios nuevos.** No se tocan los permisos de `/sys/fs/cgroup`, no se habilitan
  controladores, no hay cuotas de CPU/memoria/IO ni límites de procesos: el objetivo es
  identidad, no control de recursos.
* **Sin ventana de ejecución no controlada.** `systemd-run --scope` registra la unidad con el
  PID del hijo que todavía no ha ejecutado y espera la confirmación del gestor; el primer
  byte de código del agente ya se ejecuta dentro del cgroup. El agente nunca se lanza fuera
  del ámbito para trasladarlo después. La entrada al namespace (`ip netns exec …` o
  `nsenter -t <holder> -n -- …`) se ejecuta **dentro** del scope, y la pertenencia al cgroup
  se hereda en `fork`/`exec` (cambiar de netns no la altera).
* **`--expand-environment=no` es obligatorio.** Sin él, `systemd-run` compone un `ExecStart`
  y aplica la expansión de variables de systemd: `$$` se convierte en `$` y `$VAR` se
  expande. En E9 esto corrompió silenciosamente el argv del agente (el PID auxiliar quedó
  como `$`); el flag, disponible desde systemd 254, se exige antes de lanzar
  (`aigate.execution.cgroup.systemd_version`) y el lanzamiento falla con
  `UNSUPPORTED` si no está.
* **Limpieza automática.** `--collect` retira la unidad al terminar el proceso. `stop` opera
  solo sobre `aigate-<id>.scope` derivado de un `execution_id` validado (16 hex); nunca sobre
  una unidad ajena y nunca con nombres que vengan del navegador.

## 3. Contrato de identidad (`schema_version: 1`)

```json
{"schema_version": 1,
 "execution_id": "0123456789abcdef",
 "agent": {"name": "lab-agent", "provider": "lab", "route": "local"},
 "process": {"pid": 367050, "start_time_ticks": 3077825},
 "cgroup": {"version": 2,
            "path": "/user.slice/user-1001.slice/user@1001.service/app.slice/aigate-0123456789abcdef.scope",
            "identity": "unit:aigate-0123456789abcdef.scope"},
 "network_namespace": {"name": "aigate-lab", "identity": "net:[4026532900]"},
 "verification": {"status": "VERIFIED", "observed_at": "2026-12-07T16:43:57Z",
                  "reason": "pid_scope_netns_verified"}}
```

* `agent.*` es **configuración declarada por el servidor**, no una medición (B.4).
* `process.start_time_ticks` (campo 22 de `/proc/<pid>/stat`) impide aceptar un PID
  reutilizado.
* `network_namespace.identity` es el inodo del namespace, no su nombre: un namespace
  recreado con el mismo nombre tiene otra identidad.
* No se guarda línea de comandos, entorno, credenciales ni prompts. El registro se escribe
  atómico y con modo `0600`.
* Distinción explícita entre **identidad configurada** (`agent`), **identidad registrada**
  (`process`/`cgroup`/`network_namespace` en el lanzamiento) e **identidad observada**
  (`verification` recalculada en cada consulta).

## 4. Estados

|Estado|Significado|Cómo se produce|
|---|---|---|
|`VERIFIED`|Pertenencia comprobada en el instante indicado|PID vivo con el mismo `start_time`, mismo cgroup propio, mismo inodo de netns y presente entre los miembros|
|`NOT_RUNNING`|Ejecución finalizada o inexistente|`/proc/<pid>` desaparece|
|`MISMATCH`|Pertenencia distinta de la esperada|PID reutilizado, cgroup distinto/recreado, unidad ajena o netns distinto|
|`UNAVAILABLE`|La evidencia no es accesible|Error de lectura de `/proc`, proceso ausente del listado del cgroup|
|`STALE`|Comprobación anterior cuya vigencia no puede garantizarse|Hay registro pero el entorno ya no ofrece el mecanismo, o la observación falla por acceso|
|`UNSUPPORTED`|El entorno no admite el mecanismo|Sin cgroup v2 unificado, sin gestor de usuario o systemd < 254|

`VERIFIED` es siempre el resultado de una observación **actual**. Un registro histórico con
`VERIFIED` no convierte la ejecución en acreditada: la consola muestra ambas cosas (registro y
observación) y su hora.

## 5. Funciones públicas

```text
aigate.execution.cgroup
    detect(root, mountinfo, uid, runtime_dir) -> Support(version, unified, user_manager, systemd_run, reason)
    unit_name(execution_id) -> "aigate-<16 hex>.scope"        (ValueError si el id no vale)
    execution_id_of(path) -> str | None
    parse_proc_cgroup(text) -> str | None
    authorized(path, *, unit, uid) -> bool
    scope_command(execution_id, argv) -> list[str]
    systemd_version() -> int | None
aigate.execution.identity
    build_record(...) -> dict        load_record(path) -> dict        save_record(path, record) -> None
    verify(record, *, support, proc, uid, observed_at) -> Observation
    summarize(record, observation) -> dict      (incluye limitations)
console
    Console.execution_view() -> dict  (solo lectura; sin privilegios)
```

CLI:

```bash
# lanzar y acreditar (bloquea hasta que termina; --netns entra al namespace dentro del scope)
python -m aigate.execution launch --record var/console/execution.json \
    --agent lab-agent --provider lab --route local -- /ruta/al/agente --args…

# observar ahora (exit 0 solo si VERIFIED; 1 no acreditado; 2 registro; 3 sin soporte)
python -m aigate.execution verify --record var/console/execution.json [--json]
python -m aigate.execution show   --record var/console/execution.json
python -m aigate.execution stop   --record var/console/execution.json
```

La consola lee `$AIGATE_EXECUTION_RECORD` (ruta absoluta; por defecto
`var/console/execution.json`) y muestra el bloque *Contexto de ejecución* en la vista
Tráfico, más un chip con el estado en la barra superior. La consulta es de solo lectura y no
añade capacidades: no habla con el helper ni escribe nada.

## 6. Pruebas

|Caso|Tipo|Dónde|
|---|---|---|
|Detección de soporte y motivo|árbol falso|`tests/unit/test_execution_identity.py::test_support_detection_reports_reason`|
|cgroup v2 ausente ⇒ `UNSUPPORTED`|árbol falso|`…::test_support_without_cgroup2_is_unsupported`|
|Nombres de unidad solo desde IDs validados|unitario|`…::test_unit_names_come_only_from_validated_ids`|
|Padre + descendientes pertenecen|árbol falso y kernel real|`…::test_verified_main_process_and_descendants`, `…::test_kernel_real_scope_identity_and_cleanup`|
|Proceso ajeno (otro cgroup, mismo netns) fuera del grupo|árbol falso y kernel real|`…::test_foreign_process_is_not_a_member_even_in_same_namespace`|
|PID reutilizado ⇒ `MISMATCH`|árbol falso|`…::test_reused_pid_is_rejected`|
|Proceso desaparecido ⇒ `NOT_RUNNING`|árbol falso y kernel real|`…::test_missing_process_reports_not_running`|
|Cgroup recreado ⇒ `MISMATCH`|árbol falso|`…::test_recreated_cgroup_invalidates_previous_evidence`|
|Unidad ajena ⇒ `MISMATCH`|árbol falso|`…::test_scope_of_another_unit_is_rejected`|
|Namespace recreado ⇒ `MISMATCH`|árbol falso|`…::test_recreated_network_namespace_invalidates_previous_evidence`|
|Pérdida de acceso ⇒ `UNAVAILABLE`|árbol falso|`…::test_unreadable_proc_is_unknown_not_verified`|
|Registro versionado y `0600`|unitario|`…::test_record_roundtrip_and_schema_validation`|
|Limpieza: la unidad desaparece y no queda nada|kernel real|`…::test_kernel_real_scope_identity_and_cleanup`|
|Consola degrada sin soporte / sin registro / con registro inválido|unitario|`tests/unit/test_application_execution_view.py` (`UNSUPPORTED`, `NOT_RUNNING`, `STALE`, `UNAVAILABLE`)|
|Consola `VERIFIED` con ejecución viva y límites visibles|kernel real|`…::test_live_execution_is_verified_from_the_console`|

Los casos «árbol falso» construyen `/proc` y `mountinfo` en un directorio temporal: no
acreditan el kernel, acreditan la lógica de aceptación (lo que el sistema **rechaza**). Los
casos «kernel real» crean un scope transitorio de verdad y se omiten si el entorno no lo
admite; no valida lo que sólo se puede probar con un agente LLM real (§9).

## 7. Relación con el enforcement

* nftables sigue aplicando por **namespace**, no por cgroup. Añadir cgroups no permite una
  regla exclusiva para un proceso.
* Dos procesos del mismo namespace comparten perímetro aunque estén en scopes distintos: el
  `MISMATCH` de identidad no cambia quién recibe el filtro, y la consola lo dice.
* No se crean selectores de política basados en cgroup o PID: el adaptador de enforcement no
  puede aplicarlos con el alcance anunciado. No se rellena ningún campo PID en los eventos de
  Zeek a partir de la existencia de un cgroup (CG14).
* Los cgroups no son una *feature* del ML ni alteran las once features ni el contrato de
  inferencia.

## 8. Emparejamiento con la consola y el laboratorio

```bash
# Sin soporte: la consola muestra UNSUPPORTED y todo lo demás funciona igual (I13).
python -m aigate.execution verify --record var/console/execution.json   # exit 3

# Con soporte, en el laboratorio: la consola muestra VERIFIED mientras el agente vive
AIGATE_EXECUTION_RECORD=$PWD/var/console/execution.json make dashboard
```

El registro es un dato del servidor: el navegador no puede enviar PIDs, rutas de cgroup,
nombres de unidad ni comandos.

## 9. Limitaciones declaradas

* No hay atribución individual de conexiones: la relación entre un flujo de Zeek y un proceso
  exige observación de kernel (eBPF), reservada para AIGate v2.
* La identidad no sobrevive a la ejecución: tras terminar, `NOT_RUNNING` (la evidencia
  histórica queda con su hora).
* Un agente que cambie de cgroup por su cuenta (p. ej. llamando a `systemd-run`) sale del
  ámbito: la siguiente observación devuelve `MISMATCH`.
* Los procesos de vida corta entre dos consultas no se enumeran.
* No se acredita el ejecutable ni el modelo: `agent.name` es configuración.
* Requiere systemd ≥ 254 con gestor de usuario. Sin él: `UNSUPPORTED`, y el producto sigue
  operando por namespace.

## 10. Preparación para AIGate v2 (eBPF), sin implementar

Un futuro observador eBPF consumiría este contrato para correlacionar conexiones con
procesos. Deberá resolver, como mínimo: identidad de ejecución (`execution_id`), identidad del
cgroup en el kernel (no la ruta), network namespace, identidad y ciclo de vida del proceso
(pid + start_time, y `pidfd` para evitar carreras), tupla de conexión y protocolo (TCP/UDP y
sockets compartidos), timestamps con su dominio de reloj, traducción de direcciones bajo NAT,
pérdidas de eventos y correlaciones ambiguas, y la calidad/procedencia de cada atribución.
Nada de esto se implementa en E9 ni se crean dependencias, servicios ni APIs especulativas.
