# DECISIONS — AIGate

> Registro de decisiones técnicas y de sus consecuencias. Cada entrada explica el concepto aplicado al proyecto, no teoría genérica.
>
> Última actualización: 2026-12-07

---

## Formato

Cada decisión incluye:

- **Decisión:** qué se ha adoptado.
- **Contexto:** por qué era necesaria.
- **Justificación:** qué problema resuelve en AIGate.
- **Consecuencias:** ventajas, límites y deuda técnica.
- **Concepto aplicado:** explicación del mecanismo subyacente.

---

## D-001 — Kali Linux Rolling como entorno de referencia

**Estado:** aceptada.

**Decisión:** usar Kali Linux Rolling (2026.3, kernel 7.1.5+kali-amd64) como entorno de desarrollo y laboratorio, en lugar del Ubuntu 24.04 LTS.

**Contexto:** el entorno real confirmado es Kali Rolling. Ya incluye Zeek, tcpdump, tshark, nftables, iproute2 y las herramientas de red y seguridad ofensiva que el proyecto necesita para construir escenarios controlados.

**Justificación:** reducir instalaciones, trabajar sobre el sistema real que se va a utilizar en el laboratorio y disponer de las herramientas de captura, inspección y filtrado sin añadir capas artificiales. Kali es Debian-based, por lo que el stack Python y los paquetes del sistema son compatibles con el enfoque previsto. Debido a que es una VM facilita el trabajo sin poner en riesgo el equipo host.

**Consecuencias:**

- Es una distribución *rolling*: las versiones cambian con el tiempo. La reproducibilidad se apoya en `requirements.txt` y en documentar las versiones del sistema, no en asumir que Kali será idéntico dentro de meses.
- La desviación respecto a Ubuntu 24.04 queda registrada aquí. No se presenta Kali como equivalente exacto; se documenta como entorno real validado.
- No se deben ejecutar actualizaciones completas del sistema sin necesidad durante el proyecto, para no romper dependencias del laboratorio.

**Concepto aplicado:** el entorno de referencia no es solo un sistema operativo; es la combinación de kernel, librerías del sistema, herramientas de red y versiones de Python. Cambiar esa combinación puede cambiar el comportamiento de Zeek, nftables o las capturas. Por eso se documenta y se valida, en lugar de darla por supuesta.

---

## D-002 — Python 3.14.8 con entorno virtual `.venv`

**Estado:** aceptada.

**Decisión:** ejecutar AIGate con Python 3.14.8 dentro de `.venv`, con `include-system-site-packages = false`.

**Contexto:** Kali instala Python y paquetes del sistema mediante `apt`. Instalar pandas, scikit-learn o Streamlit globalmente con `pip` puede entrar en conflicto con paquetes del sistema y con otros proyectos.

**Justificación:** `.venv` crea un intérprete y un directorio `site-packages` propios. Las dependencias de AIGate quedan aisladas; activar el entorno cambia qué `python` y qué `pip` se usan. El proyecto puede fijar versiones sin afectar a las herramientas del sistema.

**Consecuencias:**

- Hay que activar el entorno antes de trabajar: `source .venv/bin/activate`.
- El archivo `.venv/pyvenv.cfg` confirma `include-system-site-packages = false`; el aislamiento es real, no solo nominal.
- Python 3.14 es una versión reciente. Algunas librerías podrían no soportarla; en este entorno las dependencias instaladas pasan `pip check`, pero esa compatibilidad debe vigilarse al añadir paquetes.
- `.venv/` está ignorado por Git y no debe publicarse.

**Concepto aplicado:** un entorno virtual no copia el intérprete completo necesariamente; crea una estructura con enlaces al intérprete base y un `site-packages` separado. El aislamiento evita que una actualización de una librería para AIGate rompa una herramienta del sistema que dependa de otra versión. Es la diferencia entre «funciona en mi máquina» y «funciona con este conjunto exacto de versiones».

---

## D-003 — Separación de dependencias de ejecución y desarrollo

**Estado:** aceptada.

**Decisión:** mantener `requirements.txt` solo con dependencias de ejecución y `requirements-dev.txt` con las herramientas de desarrollo. Ambos fijan versiones exactas, incluidas las dependencias transitivas.

**Contexto:** el proyecto debe ser reproducible con presupuesto 0 € y sin herramientas adicionales de gestión. Una instalación del paquete no debe arrastrar pytest, Ruff o pre-commit.

**Justificación:** `requirements.txt` contiene el cierre de runtime de AIGate: pandas, NumPy, scikit-learn, joblib, PyYAML, Streamlit y sus dependencias transitivas. `requirements-dev.txt` incluye `-r requirements.txt` y añade pytest, Ruff, pre-commit, setuptools y sus dependencias. Así, `pip install -r requirements.txt` reconstruye el entorno de ejecución y `pip install -r requirements-dev.txt` reconstruye el de desarrollo.

**Consecuencias:**

- Se fijan también dependencias transitivas, lo que mejora la reproducibilidad pero hace los archivos más largos y sensibles a la plataforma.
- No incluyen hashes de integridad; no son lockfiles de nivel industrial.
- `requirements-dev.txt` instala runtime por transitividad mediante `-r requirements.txt`; no se duplican versiones.
- `setuptools` queda en desarrollo/build, no como dependencia de ejecución del producto.
- Las versiones se derivaron del entorno validado; no se garantiza que todas tengan wheel para otros sistemas operativos.

**Concepto aplicado:** separar runtime y desarrollo evita que una herramienta de test o lint forme parte de la superficie de instalación del producto. `requirements.txt` responde a «qué necesita AIGate para ejecutarse»; `requirements-dev.txt` responde a «qué necesita una persona para desarrollarlo y verificarlo». Ambos usan `pip` y versiones fijas, sin añadir un gestor nuevo.

---

## D-004 — `pyproject.toml` como configuración del proyecto y de herramientas

**Estado:** aceptada.

**Decisión:** usar `pyproject.toml` para metadatos del paquete, backend de build, configuración de pytest y configuración de Ruff.

**Contexto:** el proyecto necesita una configuración única y versionada para que las mismas comprobaciones se ejecuten en local y en CI.

**Justificación:** `pyproject.toml` es el estándar de Python para declarar el proyecto y centralizar herramientas. En AIGate:

- `[build-system]` declara `setuptools>=75`.
- `[project]` define nombre, versión, descripción, `requires-python = ">=3.14"` y dependencias estáticas de ejecución.
- `[project.optional-dependencies].dev` declara pytest, Ruff, pre-commit y setuptools para instalaciones de desarrollo.
- `[tool.setuptools.packages.find]` descubre `aigate*` bajo `src/`.
- `[tool.pytest.ini_options]` fija `testpaths = ["tests"]`, `pythonpath = ["src"]` y `addopts = "-ra"`.
- `[tool.ruff]` fija longitud de línea 100, objetivo `py314` y reglas `E`, `F`, `I`, `B`, `UP`.

**Consecuencias:**

- El paquete está instalado en modo editable (`pip install -e .`) y `import aigate` funciona desde el entorno.
- `setuptools 84.2.1` está instalado en `.venv` y satisface el requisito de build.
- pytest puede importar `aigate` desde `src/` sin depender de la instalación, gracias a `pythonpath`.
- Las dependencias de ejecución son estáticas y directas; `requirements.txt` conserva el cierre completo con transitivas para reproducibilidad.
- `pyproject.toml` no sustituye a un lockfile; la combinación con `requirements.txt` fijado es la que aporta reproducibilidad.

**Concepto aplicado:** `requirements.txt` responde a «qué instalar»; `pyproject.toml` responde a «qué es este proyecto y cómo se construye, prueba y lintéa». Se complementan. El primero es una foto del entorno; el segundo es la configuración estable del repositorio. Las dependencias estáticas evitan que el paquete arrastre herramientas de desarrollo.

---

## D-005 — Zeek 9.0.1 desde el repositorio oficial, no el paquete de Kali

**Estado:** aceptada.

**Decisión:** usar Zeek 9.0.1 instalado desde `https://download.opensuse.org/repositories/security:/zeek/Debian_Testing`. No usar el paquete `5.1.1-0kali3` de Kali.

**Contexto:** el paquete 5.1.1 de los repositorios Kali presentaba incompatibilidad con la versión de glibc del sistema. La instalación real se revisó antes de ejecutarla mediante una simulación.

**Justificación:** Zeek es el analizador principal del proyecto. Debe ejecutarse de forma estable y generar registros que el pipeline pueda consumir. Un paquete incompatible con la libc del sistema no es una base fiable. La versión 9.0.1 responde correctamente a `zeek --version` y el paquete figura instalado como `zeek 9.0.1-0`.

**Consecuencias:**

- Se añade un repositorio de terceros (openSUSE OBS) con su clave firmada. Hay que documentar su origen y no mezclarlo con paquetes de Kali sin control.
- `apt-cache policy zeek` muestra dos candidatos: `9.0.1-0` del repositorio de Zeek y `5.1.1-0kali3` de Kali. Una actualización descuidada podría intentar cambiar de origen; hay que revisar antes de actualizar.
- No se reinstala ni se cambia de versión en esta entrega.

**Concepto aplicado:** Zeek es un analizador de tráfico pasivo. Lee paquetes de una interfaz o de un PCAP, reconstruye flujos y aplica analizadores de protocolo. En lugar de mostrar paquetes individuales, escribe registros estructurados como `conn.log`, `dns.log`, `http.log` y `ssl.log`. En AIGate, Zeek será la fuente de verdad de los flujos: el pipeline no reinventará la reconstrucción TCP ni el parseo de protocolos. Zeek no es un firewall inline; no bloquea por sí mismo. La decisión de bloquear corresponderá al motor de políticas y a nftables.

---

## D-006 — Estructura `src/` y separación por responsabilidades

**Estado:** aceptada.

**Decisión:** organizar el código en `src/aigate/` con subpaquetes `capture`, `features`, `models`, `policy` y `enforcement`.

**Contexto:** el proyecto debe crecer desde un esqueleto hasta un pipeline con captura, features, modelo, políticas y enforcement. Sin separación, el modelo podría acabar ejecutando acciones o la lógica de red podría mezclarse con la de clasificación.

**Justificación:**

- `capture/` encapsula PCAP, simulación y Zeek.
- `features/` transforma registros en variables; no decide.
- `models/` entrena, evalúa, guarda y carga; no aplica políticas.
- `policy/` combina evidencias, umbrales, whitelist y predicción; decide.
- `enforcement/` traduce decisiones a nftables y gestiona namespaces; no clasifica.

La estructura `src/` evita importar accidentalmente desde el directorio de trabajo y obliga a que el paquete tenga una ubicación explícita. Con `pythonpath = ["src"]`, pytest puede importar `aigate` sin instalarlo; además, el paquete está instalado en modo editable, por lo que el import también funciona fuera de pytest.

**Consecuencias:**

- Cada subdirectorio contiene un `__init__.py` con docstring; Git los versiona y Python los trata como paquetes importables.
- **No son componentes implementados:** no hay funciones, clases ni lógica de captura, features, modelo, política o enforcement.
- La separación permite testear políticas sin privilegios y enforcement con un laboratorio autorizado, sin mezclar ambos.
- Los tests actuales comprueban que los paquetes se importan; no prueban comportamiento de producto.

**Concepto aplicado:** `src/` es un *layout* de empaquetado. Si el código estuviera en la raíz, un `import aigate` podría resolver al directorio actual en lugar de a la versión instalada. Con `src/`, el import es inequívoco. La separación por subpaquetes aplica el principio de responsabilidad única: un fallo en el modelo no debe poder modificar reglas de firewall por accidente. Un `__init__.py` con docstring declara la frontera del paquete; no implementa la funcionalidad.

---

## D-007 — Separación de datos `raw`, `processed`, `external`, `interim` y `manifests`

**Estado:** aceptada.

**Decisión:** usar `data/raw/`, `data/processed/`, `data/external/`, `data/interim/` y `data/manifests/` como ubicaciones separadas.

**Contexto:** el proyecto generará PCAP propios, datos derivados, datos intermedios, manifiestos de procedencia y datasets complementarios de terceros.

**Justificación:**

- `raw/`: capturas originales. Deben ser inmutables. Si se reprocesan, no se sobrescriben.
- `processed/`: características, agregados y datasets listos para el modelo. Son derivados y deben poder regenerarse desde `raw/`.
- `external/`: datasets de terceros. Tienen su propia licencia, formato y limitaciones; no se mezclan con las capturas propias.
- `interim/`: resultados intermedios de transformaciones que todavía no son el dataset final.
- `manifests/`: metadatos de capturas y sesiones (proveedor, escenario, etiqueta, timestamps, namespace, método de generación). Relacionan cada dato con su procedencia.

Esta separación permite auditar el origen de cada dato y evita que un dataset externo contamine sin control el conjunto experimental de AIGate.

**Consecuencias:**

- Actualmente existen los cinco directorios con `.gitkeep`; no hay datos.
- El formato exacto de los manifiestos se definirá en la Entrega 3, cuando existan capturas reales.
- Los cinco directorios están ignorados por Git salvo sus marcadores `.gitkeep`.

**Concepto aplicado:** «raw» es el dato tal como se capturó; «interim» es una transformación parcial; «processed» es el resultado reproducible; «external» es un dato que no controlamos; «manifests» describe qué es cada dato. Mezclarlos impide saber si un resultado proviene de una captura propia o de un dataset ajeno, y dificulta reproducir el pipeline. En un proyecto de ML, la trazabilidad del dato es parte de la validez del resultado.

---

## D-008 — Protección de PCAP, datasets y artefactos con `.gitignore`

**Estado:** aceptada.

**Decisión:** ignorar `.venv/`, cachés, `data/raw/*`, `data/processed/*`, `data/external/*`, `data/interim/*`, `data/manifests/*`, `models/*`, `*.pcap`, `*.pcapng`, `*.log` y archivos `.env`, manteniendo `.gitkeep` como excepción. Añadir además controles automáticos de secretos y tamaño en pre-commit.

**Contexto:** las capturas de tráfico y los datasets pueden contener información sensible y pueden ser grandes. Git conserva el historial: borrar un archivo en un commit posterior no lo elimina de commits anteriores.

**Justificación:**

- Un PCAP puede incluir cookies, tokens, credenciales en HTTP, nombres de usuario, direcciones internas o metadatos de sesión. Aunque el tráfico sea de laboratorio, no debe publicarse sin revisión.
- Los datasets pueden tener licencias que impiden su redistribución.
- Los modelos y datos derivados son reproducibles; no necesitan estar en Git.
- `.env` puede contener claves de API. Nunca debe versionarse; si hace falta una plantilla, se usará `.env.example` sin valores reales.
- Los manifiestos también pueden contener metadatos sensibles; se ignoran por defecto.

**Consecuencias:**

- `.gitkeep` permite conservar la estructura de directorios vacíos sin subir su contenido.
- La protección no es completa: `*.joblib`, `*.pkl`, `reports/` o `artifacts/` no están cubiertos explícitamente. Se ampliará cuando se definan esas rutas.
- pre-commit incluye `detect-private-key` y `check-added-large-files` (1 MB), por lo que los commits pasan por controles de secretos y tamaño.
- Ignorar no es lo mismo que sanitizar: antes de publicar cualquier captura habrá que revisarla y documentar el proceso.

**Concepto aplicado:** `.gitignore` evita que archivos no deseados entren en el índice de Git. No es un mecanismo de cifrado ni de control de acceso; es una barrera contra errores. La regla práctica de AIGate es: si un dato puede contener tráfico real, credenciales o información personal, no se sube. Los hooks de pre-commit añaden una segunda barrera antes de crear el commit.

---

## D-009 — pytest, Ruff, pre-commit y CI como controles de calidad

**Estado:** aceptada y automatizada.

**Decisión:** usar pytest para tests, Ruff para linting y formato, pre-commit para controles locales antes del commit y GitHub Actions para las mismas comprobaciones en remoto.

**Contexto:** el proyecto necesita controles repetibles antes de cada cambio y en CI. La calidad no debe depender de recordar comandos manuales.

**Justificación:**

- pytest descubre tests en `tests/`, permite fixtures y se integra con la configuración del proyecto. En AIGate se usarán tests unitarios para features y políticas, y tests de integración para captura y enforcement.
- Ruff sustituye a varias herramientas de linting y formato con una sola dependencia. Detecta errores comunes (`E`, `F`), orden de imports (`I`), problemas de diseño (`B`) y sugerencias de modernización (`UP`).
- `ruff format --check` verifica que el formato es consistente sin modificar archivos.
- pre-commit ejecuta Ruff, Ruff format, validación YAML/JSON/TOML, corrección de fin de archivo y espacios, detección de claves privadas, límite de tamaño y pytest antes de cada commit.
- La CI ejecuta `ruff check`, `ruff format --check` y `pytest` en un runner limpio.

**Consecuencias:**

- `python -m pytest` recoge **10 tests** de infraestructura y termina con `10 passed`, exit code 0.
- `ruff check src tests` pasa sobre 9 archivos; `ruff format --check` confirma que están formateados.
- pre-commit está instalado en `.git/hooks/pre-commit`; en la primera ejecución descargó y fijó los entornos de los hooks.
- La CI está configurada, pero no se ha ejecutado en GitHub porque no hay push.
- La secuencia `pip install -r requirements-dev.txt` + `pip install -e .` se validó en un venv limpio temporal: `pip check`, 10 tests y Ruff pasaron sin depender del `.venv` local.
- Los tests actuales validan el esqueleto (configuración, dependencias, imports, directorios, `.gitignore`, Makefile, pre-commit y CI), no la funcionalidad del producto.
- La comprobación de Zeek se omite si Zeek no está instalado, para que la CI no dependa de una herramienta del sistema.

**Concepto aplicado:** pytest es un *test runner*: descubre funciones de test, las ejecuta y reporta fallos. Ruff es un analizador estático y un formateador: no ejecuta el código, pero detecta patrones problemáticos y unifica estilo. pre-commit y CI son capas de ejecución: la primera protege el commit local; la segunda verifica que el resultado no depende de la máquina de desarrollo. Cero tests no era un error de configuración: era ausencia de tests. Se resolvió añadiendo comprobaciones reales, no ocultando el código de salida 5.

---

## D-010 — Documentación persistente y cierre honesto de entrega

**Estado:** aceptada.

**Decisión:** mantener `PROJECT_CONTEXT.md`, `PROJECT_STATUS.md`, `DECISIONS.md` y `HANDOFF.md` como fuente de verdad, y no declarar completados componentes que solo tienen directorios o herramientas instaladas sin configurar.

**Contexto:** el proyecto se desarrolla en varias conversaciones y el repositorio debe permitir retomarlo sin depender del historial del chat.

**Justificación:** la documentación persistente evita repetir decisiones, permite detectar regresiones y deja claro qué está implementado, qué está probado y qué solo está preparado. En esta entrega, esa distinción es importante: existen paquetes importables y tests de infraestructura, pero no hay pipeline de producto.

**Consecuencias:**

- La Entrega 2 queda completada técnicamente: entorno, empaquetado, automatización, tests y documentación.
- El estado real se documenta sin maquillar: los módulos de `src/aigate/` siguen sin implementación y no hay datos ni modelo.
- Los documentos se actualizan al final de cada entrega; no se crean documentos redundantes.
- No se han hecho commits; el trabajo queda en la rama `entrega-2-entorno-y-estructura` para revisión y commit del usuario.

**Concepto aplicado:** un repositorio es un contrato de estado. Si la documentación dice «implementado» cuando solo hay un paquete vacío, la siguiente persona (o la siguiente conversación) tomará decisiones sobre una base falsa. El coste de documentar una carencia es mucho menor que el de descubrirla durante la demo o la entrevista.

---

## D-011 — Makefile como interfaz única de tareas

**Estado:** aceptada.

**Decisión:** incorporar un `Makefile` con objetivos `install`, `install-dev`, `lint`, `format`, `format-check`, `test`, `check`, `pre-commit-install`, `pre-commit` y `clean`.

**Contexto:** el proyecto tiene varias comprobaciones que deben ejecutarse de forma consistente. Recordar comandos manuales invita a olvidar pasos o a ejecutarlos en un orden distinto.

**Justificación:** el `Makefile` usa rutas explícitas a `.venv/bin/python`, `.venv/bin/ruff` y `.venv/bin/pre-commit`. `make install` instala el paquete; `make install-dev` instala las dependencias de desarrollo y el paquete; `make check` ejecuta lint, comprobación de formato y tests sin modificar archivos; `make format` aplica formato. `make pre-commit` ejecuta todos los hooks.

**Consecuencias:**

- `make check` es la comprobación previa recomendada y actualmente termina con `10 passed`.
- El `Makefile` asume que `.venv` existe; no crea el entorno automáticamente para no ocultar el paso de creación.
- `make format` modifica archivos; `make check` no.
- No sustituye a la CI: la CI verifica el repositorio en un entorno limpio.

**Concepto aplicado:** un `Makefile` es una interfaz declarativa de tareas. Los objetivos `.PHONY` evitan que `make` los confunda con archivos. Al centralizar los comandos, se reduce la variación entre ejecuciones y se documenta implícitamente el flujo de desarrollo. No es una herramienta nueva del stack: es un automatizador disponible en el sistema.

---

## D-012 — Tests de infraestructura para verificar el esqueleto

**Estado:** aceptada.

**Decisión:** añadir tests de infraestructura en `tests/unit/test_infrastructure.py` que validen la configuración y el esqueleto del repositorio.

**Contexto:** la Entrega 2 no tiene funcionalidad de producto que testear, pero sí invariantes que deben mantenerse: separación de dependencias, paquete importable, directorios de datos, protecciones de `.gitignore`, objetivos del Makefile, hooks de pre-commit y comandos de CI.

**Justificación:** los tests comprueban:

- Versión de Python soportada.
- `pyproject.toml` con dependencias estáticas y `requires-python`.
- Separación de `requirements.txt` y `requirements-dev.txt`.
- Existencia de los directorios de datos y estructura.
- Importación de `aigate` y sus cinco subpaquetes.
- Patrones críticos de `.gitignore`.
- Objetivos requeridos en el Makefile.
- Hooks de Ruff, Ruff format y pytest en pre-commit.
- Comandos de lint, formato y test en el workflow de CI.
- Zeek operativo cuando está instalado; si no, el test se omite.

**Consecuencias:**

- `pytest` deja de devolver exit code 5 y pasa a `10 passed`.
- Los tests no demuestran que el pipeline funcione: solo que el esqueleto y la configuración son coherentes.
- La omisión de Zeek permite ejecutar la CI en un runner sin Zeek, sin ocultar el estado local.
- Cuando exista código de producto, se añadirán tests unitarios y de integración específicos.

**Concepto aplicado:** un test de infraestructura verifica el contrato del repositorio, no la lógica de negocio. Es útil para detectar regresiones en la configuración y para que la CI tenga algo real que ejecutar desde el primer día. No se debe crear un test vacío solo para obtener verde; cada aserción debe corresponder a una decisión del proyecto.

---

## D-013 — Codex CLI, Claude Code y OpenCode como clientes de los tres proveedores

**Estado:** aceptada.

**Decisión:** usar Codex CLI (OpenAI), Claude Code (Anthropic) y OpenCode con API de DeepSeek como clientes de agente. El usuario confirma que los tres pueden usarse sin límites para este proyecto.

**Contexto:** los tres clientes están instalados y verificados: Codex CLI `0.170.0` reporta el modelo `gpt-6.2-sol`; Claude Code `2.1.327` reporta `Claude Opus 5.5 (claude-opus-5-5)`; OpenCode `2.1.4` se conecta a DeepSeek con `deepseek-flash` (`DeepSeek-V4.1-Flash-1017`).

**Justificación:** son los clientes oficiales o documentados por cada proveedor, tienen modo no interactivo y no requieren Node.js. Usar la API directa mediría un cliente escrito por nosotros, no un agente real.

**Consecuencias:**

- El modelo por defecto puede cambiar sin cambiar la versión del cliente. Cada sesión registra `model_requested` y `model_reported`; no se promete estabilidad entre fechas.
- La confirmación de uso sin límites es del usuario, no una garantía contractual del proveedor. Si cambia, se aplica el plan de repliegue.
- No se usan cuentas nuevas, pruebas encubiertas ni credenciales compartidas.

**Concepto aplicado:** un agente es la combinación de proveedor, cliente, modelo y plan. Atribuir un comportamiento de red solo al proveedor confunde cuatro variables en una.

---

## D-014 — Un network namespace y un veth por sesión, con captura en el extremo host

**Estado:** aceptada.

**Decisión:** aislar cada sesión en un namespace propio conectado al host por un veth, capturar con tcpdump en el extremo host, con snaplen completo y sin filtro BPF.

**Contexto:** sin aislamiento, el tráfico de tres agentes y del host se mezcla y la etiqueta de sesión deja de ser verificable. El piloto confirmó que la topología funciona: 32 paquetes capturados en `veth-h-s01` y `401` de `api.deepseek.com` sin credenciales.

**Justificación:** el extremo host del veth es el único punto por el que pasa todo el tráfico del namespace. Capturar ahí evita duplicar paquetes, ve direcciones pre-NAT y no añade procesos dentro del entorno medido.

**Consecuencias:**

- Los nombres de interfaz están limitados a 15 caracteres: `lab_id` es de 1–8 caracteres alfanuméricos.
- Se requiere root y hay una sola sesión activa a la vez, porque la tabla nftables es global.
- El estado se guarda en `/run/aigate-lab/<lab_id>.env` para restaurar `ip_forward` con su valor previo, no con un `0` supuesto.
- No se captura loopback del namespace, sockets Unix ni el interior de TLS.

**Concepto aplicado:** un namespace de red es una pila completa (interfaces, rutas, ARP, sockets), no un filtro. El veth es el cable virtual que la conecta al host; el punto de captura determina qué se puede afirmar después.

---

## D-015 — DNS público por namespace e IPv6 desactivado solo dentro del namespace

**Estado:** aceptada.

**Decisión:** escribir `nameserver 1.1.1.1` en `/etc/netns/<ns>/resolv.conf` y desactivar IPv6 con `sysctl` dentro del namespace, sin tocar el host.

**Contexto:** una caché DNS del host oculta consultas y una ruta IPv6 no NATeada rompe la reproducibilidad. El piloto verificó ambos valores dentro del namespace.

**Justificación:** el DNS clásico queda visible en el PCAP y en `dns.log`; desactivar IPv6 elimina una ruta que no está cubierta por la captura ni por el NAT IPv4.

**Consecuencias:**

- El dataset representa IPv4. Es una desviación declarada respecto a una red doméstica real.
- Si un cliente usa DoH, la consulta DNS no aparecerá; se detecta por destino/SNI y se etiqueta.
- El host conserva su configuración IPv6 intacta.

**Concepto aplicado:** el aislamiento debe ser verificable, no implícito. Un `sysctl` dentro del namespace cambia solo esa pila; el mismo comando en el host cambiaría todo el sistema.

---

## D-016 — 27 sesiones positivas, 7 controles negativos y etiqueta `CLIENT_RUNTIME_IDLE`

**Estado:** aceptada.

**Decisión:** mantener el diseño 3 familias × 3 agentes × 3 repeticiones = 27 sesiones, más 7 controles negativos. Añadir una etiqueta de sesión propia para el control N-06: `CLIENT_RUNTIME_IDLE`.

**Contexto:** el control N-06 mide el tráfico de un cliente instalado pero sin prompt (heartbeat, telemetría, comprobación de actualización). Mezclarlo con `NON_AGENT_REFERENCE_SESSION` impide tratarlo de forma independiente en el motor de políticas.

**Justificación:** el usuario quiere poder bloquear ese tráfico por separado o habilitarlo de forma explícita. Una etiqueta propia permite una regla `ALLOW`/`BLOCK` diferenciada sin reclasificar las otras referencias.

**Consecuencias:**

- `CLIENT_RUNTIME_IDLE` es una etiqueta de sesión; la taxonomía canónica de cinco clases del prompt maestro se mantiene para los informes, con un mapeo documentado.
- El motor de políticas puede tratar `CLIENT_RUNTIME_IDLE` como clase bloqueable independiente.
- Cualquier reducción de las 27 sesiones requiere aprobación y se registra como limitación.

**Concepto aplicado:** separar «estar instalado» de «ejecutar una tarea» evita que un clasificador aprenda la firma de la telemetría y la llame detección de agente.

---

## D-017 — Etiquetado de sesión y de procedencia de flujo, incluido MCP iniciado por el agente

**Estado:** aceptada.

**Decisión:** etiquetar la sesión por diseño experimental y cada flujo por reglas de destino versionadas. El tráfico MCP iniciado por el agente se etiqueta como `AGENT_TOOL_MCP` y cuenta como tráfico asociado al agente.

**Contexto:** durante la captura no hay tráfico humano. Si el agente inicia un servidor MCP o una herramienta externa, ese flujo forma parte de la sesión aunque no vaya al proveedor.

**Justificación:** ignorarlo produciría falsos `UNKNOWN_IN_SESSION` y perdería justamente el tráfico de herramientas que el proyecto quiere estudiar. Etiquetarlo como `AGENT_TOOL_MCP` lo distingue del tráfico al modelo sin confundirlos.

**Consecuencias:**

- Sigue sin haber atribución por paquete: el flujo se asocia a la sesión, no al modelo.
- Un flujo MCP a un tercero puede contener datos que no controlamos; se documenta y no se publica.
- Las reglas de destino se congelan por versión (`labelling_rules_version`); un host nuevo no se reclasifica retroactivamente.

**Concepto aplicado:** la procedencia es una afirmación sobre quién inició el flujo y hacia dónde, no sobre qué modelo generó cada byte.

---

## D-018 — Manifiesto YAML v1 validado con JSON Schema

**Estado:** aceptada.

**Decisión:** definir `manifest-v1.schema.json` y validar cada manifiesto con `jsonschema` (Draft 2020-12) y PyYAML. La validación se ejecuta en tests y antes de aceptar una sesión.

**Contexto:** `jsonschema` ya estaba presente como dependencia transitiva fijada (`4.26.0`) en `requirements.txt`; no se añade ningún paquete nuevo. La alternativa era un validador manual con comprobaciones dispersas.

**Justificación:** un esquema declarativo es reutilizable por CI y por herramientas externas, produce errores precisos y evita que el validador se desvíe del documento. El coste diferencial es cero porque la dependencia ya está instalada.

**Consecuencias:**

- `additionalProperties: false` obliga a versionar el esquema si se añaden campos.
- El esquema vive en `src/aigate/capture/manifest-v1.schema.json` y se empaqueta con el paquete.
- Un manifiesto puede ser válido para el esquema y seguir siendo un experimento inválido (`valid: false`); son dos conceptos distintos.

**Concepto aplicado:** validar la forma no valida el contenido científico. El esquema garantiza que el manifiesto es parseable y completo; la validez experimental la decide la lista de comprobaciones.

---

## D-019 — ISCXVPN2016 (Non-VPN) como dataset externo de referencia

**Estado:** aceptada. Sustituye a la propuesta P-09, que queda rechazada.

**Decisión:** usar **ISCXVPN2016 (VPN-nonVPN, UNB/CIC)** como dataset externo principal, inicialmente solo el subconjunto **Non-VPN**. No se usa como dato de entrenamiento del clasificador de agentes.

**Contexto:** el dataset contiene 28 GB de tráfico etiquetado por tipo de aplicación (navegación, correo, chat, streaming, transferencia de ficheros, VoIP y P2P), en formato PCAP y CSV, capturado con Wireshark y tcpdump. Se publica para investigación y requiere citar a Gil et al. (ICISSP 2016).

**Justificación:** aporta tráfico de aplicaciones reales no asociado a agentes, útil como referencia externa de «no agente» y para probar la generalización del pipeline fuera de nuestro laboratorio. Es más pertinente que CIC-IDS2017 (cuyo benigno es sintético) y que MAWI (decenas de GB sin etiquetas).

**Consecuencias:**

- **No comparte la etiqueta objetivo**: no contiene sesiones de agentes de IA. Se usa como referencia/negativo externo y para análisis de dominio, nunca como positivo.
- La descarga exige un formulario con datos personales (nombre, correo, organización, país). **No se automatiza ni se rellena por el usuario**: la solicitud la hace el usuario.
- El total son 28 GB; el subconjunto Non-VPN sigue siendo grande. Se procesará una muestra estratificada y acotada, con selección documentada y hash, no el corpus completo.
- El tráfico fue generado en laboratorio con cuentas Alice/Bob y tareas guionizadas; no es una línea base de usuarios reales.
- Se guarda en `data/external/`, nunca se mezcla con `data/raw/` ni se publica.

**Concepto aplicado:** un dataset externo solo aporta valor si su distribución y su etiqueta son compatibles con la pregunta. Aquí aporta contraste de aplicaciones, no etiquetas de agente; presentarlo como otra cosa sería contaminación.

---

## D-020 — PCAP privado y publicación limitada a agregados y manifiestos saneados

**Estado:** aceptada.

**Decisión:** los PCAP y los logs Zeek crudos permanecen en el equipo y nunca se publican. Solo se publican esquema, manifiestos saneados y estadísticas agregadas.

**Contexto:** un PCAP contiene direcciones IP, consultas DNS, SNI, certificados y metadatos de temporización. Aunque TLS cifre el contenido, esos metadatos pueden ser sensibles.

**Justificación:** el valor del proyecto está en el método y en las features, no en exponer tráfico de terceros o credenciales. La reproducibilidad se apoya en el manifiesto y en los scripts, no en publicar la captura.

**Consecuencias:**

- `data/raw/`, `data/processed/`, `data/manifests/` y `data/work/` están ignorados por Git.
- Los manifiestos se revisan antes de compartirse: sin rutas absolutas, correos ni tokens.
- Los prompts se guardan como hash; el texto vive en `fixtures/` solo si es propio.
- `capture.meta.json` guarda el hash del comando, no su texto: un comando puede contener por error una ruta con nombre de usuario o una credencial.

**Concepto aplicado:** minimización de datos. Se publica lo necesario para verificar el método, no lo necesario para reconstruir la vida de los sujetos capturados.

---

## D-021 — Mantener OpenCode Go y la API directa de DeepSeek

**Fecha:** 2026-12-01.

**Decisión:** conservar ambas rutas en la recogida de datos. OpenCode Go integra
la matriz base de 27 sesiones y la API directa de DeepSeek añade una comparación
de hasta nueve sesiones según el presupuesto acordado. Ambas usan OpenCode
como cliente y se registran por separado con `plan: opencode-go` y
`plan: deepseek-direct`.

**Evidencia:** en el piloto, Go estableció TLS con `opencode.ai` y OpenCode
informó `step-5`. La ruta directa usó `deepseek/deepseek-flash` y estableció
TLS con `api.deepseek.com`. Los PCAP de Go permiten identificar el gateway
observado. El modelo y el proveedor detrás del gateway se documentan según lo
que informe el cliente o el servicio.

**Impacto:** esta decisión amplía D-013 para OpenCode. Los resultados se
desglosan por ruta y se conserva la distinción entre el destino de red y
el modelo registrado.

---

## D-022 — Manifiesto v2: un único contrato para agentes y controles

**Fecha:** 2026-12-01. **Estado:** aceptada.

**Decisión:** congelar `manifest-v1.schema.json` sin modificarlo y crear
`manifest-v2.schema.json`, que representa sesiones de agente, de control, de piloto y de matriz con
un solo contrato. El pipeline lee `data/manifests/v2/`.

**Contexto:** el esquema v1 no podía representar un control: `phase` solo admitía
`design|pilot|main`, `agent_provider` solo los tres proveedores y `scenario_family` solo `F1|F3`.
Los ocho controles quedaron registrados en un `control.tsv` paralelo, sin validación de esquema.

**Justificación:** dos pipelines conceptualmente distintos obligan a dos rutas de lectura y solo una
valida. Un contrato único permite `null` donde no hay dato y prohíbe el proveedor ficticio.

**Consecuencias:** los 44 manifiestos v1 se migran con `scripts/sanitize_dataset.py`; la migración es
determinista, idempotente y no destructiva. Los controles declaran `null` en `model_provider`,
`model_name`, `agent_client`, `access_path`, `gateway_provider` y `scenario_family`, con anomalías
explícitas. Añadir un campo obliga a versionar el esquema otra vez.

**Concepto aplicado:** un esquema es un contrato de validez. Si un tipo de registro no cabe, el
problema no es el registro: es el esquema.

---

## D-023 — Identidad del modelo frente al servicio de red

**Fecha:** 2026-12-01. **Estado:** aceptada.

**Decisión:** tratar `model_provider`, `model_name`, `agent_client`, `access_path`,
`gateway_provider` y `network_service` como conceptos independientes, definidos en
`config/routes.yaml`. La red observada nunca sobrescribe el proveedor declarado.

**Contexto:** en la ruta OpenCode Go, desde Kali no se observa ningún destino de DeepSeek; el
gateway es lo visible. Deducir `model_provider` del SNI produciría `provider = opencode`, que es
falso: el modelo sigue siendo de DeepSeek.

**Justificación:** la inferencia red→proveedor confunde cuatro variables en una y destruye la
comparabilidad entre rutas. `assert_route_consistent` falla si alguien la reintroduce.

**Consecuencias:** la ausencia de destinos del proveedor no invalida una sesión; se documenta como
comportamiento esperado de la ruta. El análisis de tráfico se hace por `access_path`, no por
proveedor.

**Concepto aplicado:** lo que la red demuestra es a qué servicio se conectó el cliente. Quién
ejecuta la inferencia aguas arriba no se deduce de un SNI.

---

## D-024 — Ruta dual de DeepSeek

**Fecha:** 2026-12-01. **Estado:** aceptada. Amplía D-021.

**Decisión:** `DeepSeek-V4.1-Flash` se ejecuta por `direct_deepseek_api` y por `opencode_go`; ambos
son el mismo modelo y proveedor, con rutas distintas. Se registran por separado y se analizan
separadas.

**Contexto:** la matriz incluye nueve sesiones por ruta. La ruta directa observó `api.deepseek.com`;
la ruta Go observó el gateway de OpenCode y el cliente informó `step-5`.

**Justificación:** la ruta afecta al tráfico, a la latencia y a lo que el host puede ver, pero no al
proveedor del modelo. Presentarlas como dos proveedores inflaría artificialmente la diversidad del
dataset.

**Consecuencias:** `route_id` y `access_path` son obligatorios en las sesiones de agente; el desglose
por ruta se reporta siempre. Un modelo distinto tras el gateway se documenta según lo que informe el
cliente, nunca por inferencia de red.

**Concepto aplicado:** la generalización se mide sobre lo que cambia de verdad. Si dos rutas
comparten modelo, la diferencia observada es de infraestructura de acceso.

---

## D-025 — Frontera de features

**Fecha:** 2026-12-01. **Estado:** aceptada.

**Decisión:** las variables del modelo se seleccionan por allowlist (`MODEL_FEATURES`) en el orden
declarado. Los identificadores de red y sesión pueden usarse como representación interna transitoria
(`ts`, `uid`, IPs, puertos) y nunca llegan a `X`.

**Contexto:** `conn.log` y `ssl.log` traen IP, puerto y SNI en la primera fila. Un `drop` deja fuera
lo que alguien recordó excluir; una allowlist deja fuera todo lo demás.

**Justificación:** el destino identifica al agente. Usarlo como predictor convierte el clasificador en
una consulta a la tabla de hosts y hunde la evaluación.

**Consecuencias:** `tuple(X.columns) == MODEL_FEATURES` es la aserción central de los tests, junto a
`set(X.columns).isdisjoint(FORBIDDEN_MODEL_FIELDS)`. Un campo nuevo en un log de Zeek no entra solo.
`has_dns`, `has_http` y `has_ssl` quedan para QA y EDA.

**Concepto aplicado:** un contrato que prohíbe por lista blanca falla cerrado; uno que prohíbe por
lista negra falla en cuanto alguien añade una columna.

---

## D-026 — Unidad de aprendizaje: flujo con contexto retrospectivo

**Fecha:** 2026-12-01. **Estado:** aceptada.

**Decisión:** la observación es un flujo de `conn.log` más features de contexto en `[t-60 s, t]`.
`groups = session_id`.

**Contexto:** reducir todo a una fila por sesión perdería 727 flujos en 44 filas; usar flujos sin
contexto ignora el comportamiento de ráfaga que distingue automatización de agente.

**Justificación:** el contexto retrospectivo aporta intensidad y diversidad de destinos sin filtrar
información del futuro.

**Consecuencias:** las ventanas se calculan solo con eventos anteriores; el test añade tráfico futuro
y comprueba que las features previas no cambian. Los flujos de una misma sesión no son
independientes, y por eso `session_id` viaja en `groups`.

**Concepto aplicado:** una ventana que mira hacia delante parece inofensiva y arruina la evaluación,
porque en producción el futuro no existe.

---

## D-027 — Independencia experimental por sesión

**Fecha:** 2026-12-01. **Estado:** aceptada.

**Decisión:** ninguna sesión se divide entre entrenamiento y test. `groups = session_id` y la
evaluación es agrupada.

**Contexto:** 727 flujos de 44 ejecuciones no son 727 experimentos independientes: los flujos de una
sesión comparten cliente, modelo, día y tarea.

**Justificación:** dividir por flujos filtra información de la misma ejecución a ambos lados y
produce métricas que no se sostienen fuera del laboratorio.

**Consecuencias:** el desbalance se mide en sesiones, no en flujos. Con 8 sesiones negativas, el test
agrupado deja pocas para evaluar: se reporta FPR por condición y se declara la limitación.

**Concepto aplicado:** la unidad de independencia es la unidad de aleatorización del experimento, no
la fila del fichero.

---

## D-028 — Procedencia de flujo no es predictor

**Fecha:** 2026-12-01. **Estado:** aceptada. Materializa D-017.

**Decisión:** `config/provenance-rules-v1.yaml` y `src/aigate/capture/provenance.py` clasifican cada
conexión en una de las seis categorías, con cobertura exhaustiva
(`sum(flow_provenance_counts) == conn_rows`). La procedencia se guarda en el manifiesto y no entra en
`X`.

**Contexto:** D-017 declaraba reglas que no existían en código: los 44 manifiestos tenían
`flow_provenance_counts: {}`. Sin identidad de proceso, `AGENT_TOOL_MCP` y `AGENT_RUNTIME` no son
demostrables.

**Justificación:** materializar las reglas convierte una decisión de papel en un dato auditable, y
declarar `UNKNOWN_IN_SESSION` cuando no hay evidencia es más útil que inventar una categoría.

**Consecuencias:** 375 de los 727 flujos del inventario quedan como `UNKNOWN_IN_SESSION`, casi todos
DNS y destinos no documentados. Un host nuevo no se reclasifica retroactivamente: la versión de
reglas está congelada.

**Concepto aplicado:** la procedencia es una afirmación sobre quién inició un flujo. Si no se puede
demostrar, se etiqueta como desconocida, no como probable.

---

## D-029 — Inventario como único punto de entrada

**Fecha:** 2026-12-01. **Estado:** aceptada.

**Decisión:** la cadena es `manifiestos validados → reglas de selección → dataset_sessions.tsv →
pipeline de features`. Prohibido descubrir muestras con `Path("data/processed").glob("*")`.

**Contexto:** `data/processed/` contiene 52 directorios: 36 sesiones de agente, 8 controles y 8
pilotos, cuatro de ellos sin PCAP. Un glob los mezcla todos.

**Justificación:** un piloto etiquetado como positivo infla la clase mayoritaria y rompe la
independencia entre repeticiones. `load_inventory()` lee el TSV y un test comprueba que un directorio
extra se ignora.

**Consecuencias:** el inventario se regenera con `scripts/sanitize_dataset.py inventory`, que es de
solo lectura sobre los artefactos: no ejecuta Zeek ni modifica logs ni manifiestos.

**Concepto aplicado:** un directorio de salida no es un conjunto de datos. La selección es una
decisión, y las decisiones se escriben.

---

## D-030 — Controles negativos: más sesiones, no remuestreo

**Fecha:** 2026-12-01. **Estado:** aceptada.

**Decisión:** el desbalance se corrige con sesiones negativas independientes, no con duplicación,
SMOTE ni oversampling previo al split. Prioridad de ampliación: `HUMAN_REFERENCE`,
`AUTOMATION_NON_AI`, `CLIENT_RUNTIME_IDLE` y `BACKGROUND_NOISE`.

**Contexto:** el inventario tiene 36 sesiones positivas y 8 negativas; dos condiciones cuentan con una
sola sesión y dos flujos.

**Justificación:** duplicar filas de una misma sesión crea la ilusión de muestra sin añadir
información, y el modelo memoriza la sesión duplicada.

**Consecuencias:** mientras la ampliación no se ejecute, las métricas por condición son
descriptivas, no concluyentes. Las capturas nuevas requieren intervención humana y no se simulan.

**Concepto aplicado:** el tamaño de muestra efectivo es el número de ejecuciones independientes, no
el número de filas.

---

## D-031 — `HUMAN_REFERENCE` admite automatización decidida por el operador

**Fecha:** 2026-12-01. **Estado:** aceptada por el usuario.

**Decisión:** mantener la sesión `N-05` generada con `curl` y Python bajo decisión explícita del
operador como `HUMAN_REFERENCE`, y declararlo como limitación del dataset. No se re-etiqueta ni se
excluye.

**Contexto:** el cierre correctivo detectó que la primera `N-05` se produjo con `fixture_control`, que
ejecutaba las peticiones tras pulsar Intro. La regla del prompt de ejecución prohíbe automatizar esa
condición, de modo que su etiqueta no estaba respaldada por la procedencia.

**Justificación:** el usuario considera que lanzar la actividad con un script bajo su decisión y
lanzarla a mano miden prácticamente la misma condición. La etiqueta se conserva y la diferencia queda
escrita, que es lo que el principio de trazabilidad exige: no ocultar el método, sino declararlo.

**Consecuencias:**

- Las seis sesiones `HUMAN_REFERENCE` del inventario no son homogéneas: una es automatización con
  decisión humana y cinco son actividad manual. El método consta en `description`.
- En el análisis por condición, `HUMAN_REFERENCE` se trata como «actividad operada por una persona»,
  no como «actividad escrita a mano». Cualquier afirmación sobre comportamiento humano debe tenerlo
  en cuenta.
- El script mantiene la ventana manual como camino por defecto (`controls N-05`); no vuelve a ejecutar
  peticiones por su cuenta.

**Concepto aplicado:** una etiqueta no es una intención, es una afirmación sobre la procedencia. Si la
procedencia tiene una excepción, la excepción se documenta en el dataset, no se borra del historial.

---

## D-032 — `BACKGROUND_NOISE` se queda como está y se declara

**Fecha:** 2026-12-01. **Estado:** aceptada por el usuario.

**Decisión:** no se añaden sesiones de `N-01` ni se inventa actividad de fondo. La condición queda con
la única sesión válida y se declara como limitación del dataset.

**Contexto:** de tres capturas de `N-01`, dos registraron cero paquetes durante 300 s y se excluyeron
con `no_traffic_captured`. Un namespace vacío y con IPv6 desactivado no genera ni ARP ni NDP, así que
«ruido de fondo» no existe por sí solo en este laboratorio.

**Justificación:** fabricar tráfico de fondo para llenar una etiqueta sería inventar la condición que
se pretende medir. Declarar la escasez es más útil que rellenarla con actividad que no representa una
red doméstica.

**Consecuencias:**

- `BACKGROUND_NOISE` cuenta con 1 sesión y 21 flujos de las otras tres sesiones con esa etiqueta.
  Cualquier métrica por condición sobre ella es descriptiva, no concluyente.
- El ruido de red real llega con ISCXVPN2016 como población externa, no con capturas propias vacías.
- Si en el futuro se quiere ruido propio, hay que decidir primero qué actividad lo produce y
  registrarla como parte del método.

**Concepto aplicado:** una clase negativa vacía no es una muestra; es una casilla. Rellenarla con algo
que no es la condición medida contamina más que documentarla.

---

## D-033 — Ventana cerrada con empates simétricos y salida alineada

**Fecha:** 2026-12-02. **Estado:** aceptada por el usuario.

**Decisión:** las tres features de ventana cuentan los flujos de la misma sesión con `ts` en el
intervalo cerrado `[t-60 s, t]`, comparado en microsegundos enteros. Los flujos con el mismo `ts` se
cuentan mutuamente. La salida `i` corresponde a la fila `i` de la entrada (orden físico de
`conn.log`).

**Contexto:** Zeek escribe `conn.log` al cerrar cada flujo. Las ventanas se calculaban en orden de
`ts` y se emparejaban con el orden físico, así que 1.193 de 1.341 filas llevaban las ventanas de otro
flujo (83 de 88 sesiones desordenadas, 7 con empates).

**Justificación:** con empates asimétricos el resultado dependería del orden de escritura de Zeek,
que no es una propiedad del tráfico. El intervalo cerrado mantiene la garantía de no-futuro: un flujo
estrictamente posterior nunca cambia una fila anterior.

**Consecuencias:** `X` cambia en 1.193 filas respecto a E3; forma, `y` y `groups` no cambian. La fila
sigue existiendo solo al cerrar el flujo: el modelo clasifica flujos terminados, no decide en el primer
paquete (`docs/FEATURES.md` §3.2).

---

## D-034 — Dirección con perímetro `/32` configurable, desde la perspectiva del agente

**Fecha:** 2026-12-02. **Estado:** aceptada por el usuario.

**Decisión:** la dirección de un flujo (`outbound`, `inbound`, `internal`, `external`, `unknown`) se
calcula respecto a un perímetro explícito, por defecto `10.203.1.2/32`, el `ns_ip` del agente. Se
cambia con `--monitored-network` (repetible, IPv4/IPv6). Es metadato de QA y nunca entra en `X`.

**Contexto:** la captura se hace en `veth-h-s01`; el host y el fixture usan `10.203.1.1`. Con
`10.203.1.0/30` el tráfico al fixture sería `internal`.

**Justificación:** la pregunta del proyecto es qué hace el agente. `/32` describe el tráfico desde su
punto de vista y no oculta el fixture como tráfico interno.

**Consecuencias:** el artefacto registra el perímetro y rechaza un `ns_ip` de manifiesto fuera de él.
Corpus: 1.320 `outbound`, 7 `inbound`, 14 `external`.

---

## D-035 — Artefacto de features privado de tres ficheros

**Fecha:** 2026-12-02. **Estado:** aceptada por el usuario.

**Decisión:** `make features` publica `data/processed/features/` con `features.tsv` (`row_id`, once
features, `target`, `group`), `context.tsv` (QA y trazabilidad, nunca predictores) y `summary.json`
(contrato, parámetros, huellas, QA). El artefacto es privado, se publica de forma atómica y se relee
con `load_artifact()`, que verifica huellas, columnas, dtypes y `row_id`.

**Justificación:** separar lo que entra al modelo de lo que solo sirve para auditar evita que un
identificador llegue a `X` por comodidad. Las huellas hacen comprobable que E5 entrena sobre lo
validado.

**Consecuencias:** `write_artifact()` solo escribe en un destino nuevo, un directorio vacío o un
artefacto propio reconocido (tres ficheros regulares y `content_fingerprint` coherente). Rechaza las
entradas, sus ancestros, su interior, los enlaces y los directorios con contenido ajeno, comparando
rutas resueltas. Aparta el artefacto anterior a un respaldo nuevo y propio, y nunca borra un respaldo
preexistente.

---

## D-036 — Los 21 flujos de enlace se conservan en E4

**Fecha:** 2026-12-02. **Estado:** aceptada por el usuario.

**Decisión:** las 14 solicitudes de router ICMPv6 (RS, tipo 133, link-local → `ff02::2`, `external`) y
los 7 ICMP «destino inalcanzable» (tipo 3, host → namespace, `inbound`, en `HUMAN_REFERENCE`) se
quedan en `X`. E4 no los filtra.

**Contexto:** son tráfico real del enlace del laboratorio y aparecen en ambas clases (RS: 2 sesiones de
agente y 12 de control). Matiza D-032: aunque el namespace tenga IPv6 desactivado, el enlace sí
emite solicitudes de router.

**Justificación:** filtrarlos sería una regla de selección nueva decidida sin medir su efecto.

**Consecuencias:** la Entrega 5 hace un análisis de sensibilidad **separado** para las 14 RS y los 7
ICMP inalcanzables (métricas con y sin cada grupo) antes de decidir una regla. Resultado y regla
final en D-038; corrección del tipo ICMP en D-040.

---

## D-037 — Pesos inversos al tamaño de sesión en el modelo canónico

**Fecha:** 2026-12-06. **Estado:** aceptada por el usuario (propuesta P-16 de E5).

**Decisión:** el modelo canónico se entrena con `sample_weight = 1/flujos de la sesión`, normalizado a
media 1 en las filas de entrenamiento, aplicado al escalado y al estimador; sin `class_weight`.

**Contexto:** las sesiones tienen de 2 a 49 flujos. E5 comparó pesos uniformes y por sesión dentro del
protocolo congelado y la regla de selección eligió RF con pesos por sesión (F1 ponderado de desarrollo
0,939 frente a 0,933).

**Justificación:** la unidad independiente es la sesión (D-027); sin ponderar, unas pocas sesiones
largas dominan el ajuste. La justificación es metodológica y no depende de la mejora de F1, que es
pequeña y no concluyente con una sola partición.

**Consecuencias:** `Protocol.weightings` conserva ambas opciones para comparar; el bundle registra la
ponderación en `metadata.json`.

**Concepto aplicado:** igualar la contribución total de cada unidad independiente evita que el
estimador optimice sobre todo para las ejecuciones con más flujos.

---

## D-038 — D-036 sin regla de filtrado tras la sensibilidad de E5

**Fecha:** 2026-12-06. **Estado:** aceptada por el usuario (propuesta P-17 de E5).

**Decisión:** no se introduce ninguna regla que retire los flujos de enlace; el modelo canónico se
entrena y evalúa con los 1.341 flujos.

**Contexto:** con los mismos folds por sesión, retirar A, B o ambos cambia el F1 ponderado ≤ 0,002 y la
FPR ponderada ≤ 0,02 sobre las mismas filas (`MODEL_CARD.md` §8).

**Justificación:** sin mejora apreciable, un filtro solo añadiría complejidad y una regla más que
reproducir en inferencia.

**Consecuencias:** la sensibilidad sigue calculándose en cada `make train` (`evaluation.json`,
`d036`); retirar filas no recalcula ventanas E4, así que la medida es de inclusión como ejemplos.

---

## D-039 — El ML solo puede producir `ALERT` o `REVIEW`

**Fecha:** 2026-12-06. **Estado:** aceptada por el usuario (propuesta P-18 de E5).

**Decisión:** en E6 la clase o el score ML solo pueden alimentar una regla «agent-like estadística»
con umbral explícito cuyo resultado sea `ALERT` o `REVIEW`. Nunca `BLOCK` y nunca `ALLOW` frente a una
regla determinista.

**Contexto:** test congelado: FPR 29/88 por flujo (0,236 ponderada por sesión), 21/46 en clientes de IA
en reposo, y recall 0,17–0,60 ante un proveedor no visto.

**Justificación:** un tercio de falsos positivos hace inaceptable un bloqueo autónomo; un score sin
calibrar tampoco debe autorizar tráfico que una política determinista deniega.

**Consecuencias:** el motor de E6 trata la predicción como evidencia estadística separada; modelo
ausente o incompatible equivale a «sin clasificación ML» y la política sigue sin esa regla.

---

## D-040 — Corrección RS/RA en el grupo A de D-036

**Fecha:** 2026-12-06. **Estado:** aceptada por el usuario (propuesta P-19 de E5).

**Decisión:** los 14 flujos del grupo A se documentan como solicitudes de router ICMPv6 (RS, tipo 133),
no como anuncios (RA, tipo 134).

**Contexto:** `tcpdump -r` sobre el PCAP original muestra `router solicitation` hacia `ff02::2`. Zeek
escribe el tipo del originador en `id.orig_p` (133) y el tipo contraparte en `id.resp_p` (134); E4
leyó el segundo. El grupo B es ICMPv4 tipo 3 código 3 (puerto UDP 53 inalcanzable).

**Justificación:** corrección factual respaldada por la captura.

**Consecuencias:** comprobado el 2026-12-06 que el error era solo de interpretación en la
documentación: ningún código de `src/`, `config/` ni `scripts/` usa el tipo ICMP; las features se
calculan sobre los valores crudos de Zeek (`unique_ports_60s` cuenta `id.resp_p` igual que antes), el
etiquetado es por sesión y la procedencia no depende del tipo ICMP. Artefacto, recuentos y modelo no
cambian.

---

## D-041 — Precedencia: el nivel manda sobre la prioridad

**Fecha:** 2026-12-06. **Estado:** aceptada por el usuario (propuesta P-20 de E6).

**Decisión:** niveles `whitelist` (ALLOW) → `blacklist` (BLOCK) → `deterministic` (BLOCK/ALERT/REVIEW)
→ `ml` (ALERT/REVIEW) → ALLOW por defecto. Dentro de un nivel gana la menor `priority` y, a igual
prioridad, el `id` ascendente. La prioridad nunca cruza niveles: una blacklist con prioridad 1 pierde
frente a una whitelist coincidente con prioridad 100.

**Consecuencias:** resultado reproducible aunque se reordene el fichero. Cada decisión lista en
`overridden` las reglas que también coincidían y perdieron por precedencia (`lost_to`), para que la
web muestre qué regla ganó en un solapamiento.

---

## D-042 — Evidencia ausente y condición explícita de REVIEW

**Fecha:** 2026-12-06. **Estado:** aceptada por el usuario con la redacción que él mismo propuso
(P-21 de E6 modificada), implementada con sus cuatro casos de aceptación.

**Decisión:** cada selector es coincidente, incompatible o desconocido. Un selector incompatible
descarta la regla. Un selector desconocido deja la regla como candidata si los demás son compatibles.
Se examinan las candidatas que preceden a la decisión respaldada por la evidencia disponible. La
decisión es `REVIEW` si resolver el dato ausente podría cambiar entre bloquear y dejar pasar, o si
podría activar una regla explícita que exige `REVIEW`. Si la diferencia posible es solo entre ALLOW y
ALERT, se conserva la decisión respaldada, incluida la alerta, y la regla candidata y el campo ausente
quedan en `missing_evidence`. Con modelo ausente o incompatible se aplica D-039 y se continúa sin
evaluar las reglas ML.

**Concreción para dominios:** un selector de dominio es **incompatible** en un flujo que no puede
llevar nombre (ICMP, o servicio Zeek sin SNI ni Host, p. ej. `dns`) y **desconocido** si falta en un
flujo TLS/HTTP o de servicio no identificado.

**Contexto:** el replay privado mostró consultas DNS UDP/53 enviadas a REVIEW por una whitelist de
dominio frente a una alerta ML.

---

## D-043 — Ámbito histórico coherente con el punto de observación

**Fecha:** 2026-12-06. **Estado:** aceptada por el usuario con precisión (P-22 de E6).

**Decisión:** `historical` exige el manifiesto de la misma sesión con punto de observación
(`veth_host`), namespace e IP registrados, y una fila coherente con ese perímetro (dirección
`outbound` o `inbound`). Filas contradictorias o indeterminadas (`internal`, `external`, `unknown`)
quedan `unknown` salvo evidencia independiente. Un manifiesto de otra sesión es un error. `historical`
permite evaluar el replay; `declared` y `unknown` son evidencia ausente; `external` no coincide.
Ningún evento acredita pertenencia actual ni puede declararse `verified`.

**Consecuencias:** E7 comprobará en vivo la identidad del perímetro y la pertenencia al ámbito antes de
aplicar.

---

## D-044 — Traducción parcial a nftables evaluada sobre la revisión completa

**Fecha:** 2026-12-06. **Estado:** aceptada por el usuario con un criterio obligatorio para E7 (P-23).

**Decisión:** el MVP traduce solo IP/CIDR de destino, protocolo, puerto y `direction: outbound` en el
namespace del agente. Dominio, categoría, ML, `scope: any`, otras direcciones, ALERT y REVIEW son solo
monitorización. Si un bloqueo traducible puede alcanzar tráfico protegido por una regla previa no
representable (p. ej. whitelist por SNI), el bloqueo se excluye del plan aunque el replay no contenga
ejemplos de la excepción. El plan expone `summary.translatable`, `summary.monitor_only` con el motivo y
`not_required`.

**Criterio obligatorio para E7:** instalar solo reglas `translatable`, en `install_order`. Un plan
traducible significa «revisión traducible al filtro de red, pendiente de acreditar el ámbito en vivo»:
no autoriza a aplicar. La UI distinguirá revisión guardada, plan instalado y conectividad verificada.

---

## D-045 — Almacén local de revisiones

**Fecha:** 2026-12-06. **Estado:** aceptada por el usuario con ajuste para E8/E10 (P-24).

**Decisión:** JSON, `flock` y escritura atómica; revisiones inmutables `rNNNN`; restauración lógica como
revisión nueva. Ubicación: `--store`, si no `$AIGATE_POLICY_STORE` (ruta absoluta, independiente del
directorio de arranque), si no `var/policy/` del checkout (valor de desarrollo). Guardar sin cambios es
un resultado normal de la API (`created: false`, `outcome: unchanged`) y no crea revisión; la CLI lo
señala con código de salida 2 e imprime igualmente el resultado.

---

## D-046 — Semántica de dominios y procedencia del nombre

**Fecha:** 2026-12-06. **Estado:** aceptada por el usuario con semántica explícita (P-25).

**Decisión:** coincidencia exacta por defecto. `*.example.com` cubre cualquier profundidad
(`a.example.com`, `a.b.example.com`) y excluye `example.com`, respetando límites de etiqueta. Reglas y
observaciones se normalizan igual: minúsculas, sin punto final; el `Host` HTTP además sin puerto; un
literal IP no es nombre. TLS SNI y HTTP Host se conservan como evidencias distintas. Si discrepan, un
selector que coincide con ambos coincide, con ninguno no coincide, y con solo uno queda desconocido
(`domain (sni≠http_host)`). No se infiere dominio desde DNS ni desde la IP.

**Contexto:** en datos reales una misma IP sirve `api.anthropic.com` y `mcp-proxy.anthropic.com`: IP y
nombre observado son evidencias distintas.

---

## Propuestas históricas de E7

**Fecha:** 2026-12-06. Implementadas en `0534bde` (PR #6). Resolución definitiva abajo.

| ID | Propuesta | Motivo |
|---|---|---|
| P-26 | **Mecanismo de privilegios:** regla sudoers `NOPASSWD` para el usuario autorizado sobre un único ejecutable propiedad de root, `/usr/local/libexec/aigate-enforcer`, **sin argumentos** (`""`), con la petición JSON por stdin. El helper es una copia de root de `src/aigate/enforcement/{nft,scope,helper}.py` (solo biblioteca estándar) ejecutada con `/usr/bin/python3 -IB`; configuración en `/etc/aigate/enforcer.json` (root) y estado en `/var/lib/aigate-enforcer` (root, 0700) | Mecanismo local más sencillo invocable desde un cliente ordinario (E8); `SUDO_UID` identifica al cliente; root nunca importa código del checkout ni del `.venv` del usuario; sin demonio ni socket propio |
| P-27 | **Qué decide el cliente y qué el helper:** el cliente construye el plan tipado desde una revisión guardada (`rNNNN` + huella) con el motor E6; el helper no acepta texto nft, comandos, rutas, tablas ni namespaces, solo entradas tipadas que revalida (`plan_digest`, CIDR, puertos, protocolos, orden accept→drop, excepciones previas) y renderiza él mismo. Namespace, interfaz de perímetro, uid del agente, binario nft y directorio de estado salen solo de la configuración de root | El operador autorizado ya decide el contenido de la política; la frontera de seguridad es el **alcance** (qué namespace, qué objetos), no la semántica de las reglas. El helper no puede importar el motor E6 (pandas, código del usuario) |
| P-28 | **Acreditación del ámbito:** namespace configurado abierto y fijado por descriptor (`st_dev`, `st_ino`), distinto del namespace del host; proceso del agente por `pid` + `starttime`, fijado con `pidfd`, con el uid esperado y `/proc/<pid>/ns/net` igual al namespace fijado; inventario de todos los procesos del namespace (comparten el filtro) con descendientes marcados; nueva comprobación tras aplicar (proceso vivo y mismo, namespace no sustituido en la ruta). nft se ejecuta con `setns` sobre el descriptor validado | Un nombre, un PID, un SNI, un score o un manifiesto histórico por sí solos no acreditan nada; protege contra reutilización de PID y sustitución del namespace entre validar y aplicar |
| P-29 | **Objetos nft:** una única tabla propia `inet aigate_policy` con comentario de propiedad (`aigate-enforcer agent=… revision=… digest=… plan=… op=…`), cadena `egress` en `output` con política `accept`, guardas `oifname != <veth del namespace> return` y `ct state != new return`, reglas con `counter` y comentario por regla lógica; `accept` antes de `drop`; veredicto `drop`. Una tabla con ese nombre sin el comentario de propiedad provoca rechazo | Solo conexiones nuevas salientes que cruzan el perímetro (no loopback ni tráfico interno); sustitución atómica en una transacción validada con `nft -c`; contadores para correlacionar intentos con la regla efectiva |
| P-30 | **Estado y recuperación:** `expected_effective` = `{revision, digest}` vigente (o `null`) obligatorio en apply/rollback/cleanup; `request_id` idempotente (reintento → respuesta registrada); registro `pending` antes del kernel y reconciliación al reabrir (kernel = operación nueva → efectiva; = anterior → no aplicada; otro → restaurar la última buena). Rollback = reinstalar la revisión efectiva anterior desde el historial del helper (pila); cleanup = borrar solo la tabla propia; la restauración lógica sigue siendo `PolicyStore.restore` (sin efecto de red) | Serialización y reintentos sin doble cambio; el estado comunicado concuerda con lo verificable en el kernel tras un fallo entre kernel y registro |
| P-31 | **Laboratorio E7:** namespace `aigate-e7`, `veth-h-e7` 10.203.7.1/30 ↔ `veth-n-e7` 10.203.7.2/30, sin NAT ni `ip_forward`; fixture HTTP en 18080 (excepción) y 18443 (bloqueado) de la misma IP; agente representado por el FIXTURE `fixtures/agent_probe.py` (con un hijo), lanzado como el usuario ordinario dentro del namespace | Destino y transporte inequívocos y alcanzables sin proveedor externo; los datos de E6 (`192.0.2.10`, 443/8443) eran sintéticos |

### Propuestas históricas del correctivo E7.1

**Fecha:** 2026-12-06. Implementadas en `aebd615` (PR #7). La integración no constituye aprobación.

| ID | Propuesta | Motivo |
|---|---|---|
| P-32 | **Token de generación y vínculo de namespace:** `expected_effective = {epoch, generation, revision, digest}`; `generation` +1 solo por transición confirmada (apply/rollback/cleanup con éxito, reconciliación confirmada, rebind). El estado persiste `binding.netns_id` y cada `pending` su `netns_id`; namespace distinto → `recovery = netns_changed` sin escribir nada; operación explícita `rebind` (acredita al agente en el namespace actual, solo retira una tabla propia, no instala). Host rechazado en todas las operaciones | Cierra ABA (E7-C02) y la recuperación en el namespace equivocado o en el host (E7-C01) |
| P-33 | **`request_id` ligado a la huella de la petición:** registro `accepted` junto con `pending` antes del kernel, `done` con su respuesta; mismo id + otra huella → `request_id_conflict`; repetición → respuesta histórica marcada (`replayed`, `historical`) más el bloque `current`; ventana de 500 peticiones | Cierra E7-C03: un reintento nunca oculta una petición distinta ni confunde histórico con actual |
| P-34 | **Recuperación con propiedad y versión del helper:** una tabla `aigate_policy` ajena nunca se borra ni se sobrescribe (`recovery = foreign_table`); restauración no verificable → `failed_unverified` + `restore_unverified`; cada error y recuperación lleva `action`; cada respuesta lleva `helper_version` (huella de `nft.py`, `scope.py`, `helper.py`) para comparar instalada ↔ checkout; `enforcer.version` en la instalación; estado de E7 (formato 1) migrado sin inventar namespace (`legacy_unbound` → rebind) | Cierra E7-C01 (tabla ajena) y deja trazable qué código privilegiado produjo cada evidencia |

### Propuestas históricas de E8

**Fecha:** 2026-12-06. Resolución definitiva abajo. Detalle en `docs/DASHBOARD.md` y `docs/DESIGN_SYSTEM.md`.

| ID | Propuesta | Motivo |
|---|---|---|
| P-35 | **Registro persistente de operaciones de la consola** (`var/console` o `$AIGATE_CONSOLE_DIR`, 0700): una confirmación guarda la petición exacta (`request_id = e8-<id>`, token mostrado) y se consume una sola vez bajo `flock`; la operación existe en disco antes del primer envío; reintentar = reenviar la misma petición por acción explícita; con una operación sin resolver no se acepta otra confirmación | Doble clic, rerun, recarga, dos sesiones, reinicio y timeout sin segunda transición, sin depender de `st.session_state` (E8-C03) |
| P-36 | **Revisión efectiva reconciliada = id + digest + huella del plan** del mismo agente; si no, externa/discrepante/no reconciliada y APPLY deshabilitado | Un id `rNNNN` no identifica una revisión entre almacenes (E8-C05) |
| P-37 | **«Bloqueo verificado»** exige token estable durante la sonda, revisión reconciliada, kernel coherente, agente e hijo con timeout, control externo conectado al mismo destino, contador del drop creciente y línea base previa; si el token cambia, evidencia inconclusa | Un fallo de conexión o un contador aislados no prueban el bloqueo (E8-C06) |
| P-38 | **Superficie web**: Streamlit solo en loopback, `allowedHosts` 127.0.0.1/localhost, XSRF/CORS activos, API de agentes desactivada, sin telemetría; transporte `sudo` por defecto y `userns-lab` (núcleo en proceso) solo dentro de un namespace de usuario para el laboratorio sin sudo | Autoridad mínima y DNS rebinding; laboratorio reproducible sin privilegios sin abrir un camino genérico |
| P-39 | **Identidad visual Abrigo**: texturas originales extraídas del HTML (dos WebP byte a byte; el PNG de las tarjetas a WebP q95, PSNR 40,2 dB, por el límite de 1 MiB), servidas con `enableStaticServing`; tablas HTML del prototipo en vez de `st.dataframe`; iconos como máscaras CSS; selectores internos fijados a `streamlit==1.67.0` | Fidelidad al prototipo sin peticiones externas ni Base64 repetido |
| P-40 | **`PolicyStore.restore(..., expected_version)`** comprobado en el mismo bloqueo que `expected_head` (CLI `restore --expect-version`) | Una pestaña antigua no puede descartar cambios pendientes del borrador (E8-C02) |

## Resoluciones de E7, E7.1 y E8 (2026-12-07)

Las aprobaciones siguientes proceden del usuario, no de la integración del código. Las propuestas
históricas anteriores conservan el contexto; si hay discrepancia, manda esta resolución.

| Decisión | Origen y resolución | Alcance, consecuencias y límites |
|---|---|---|
| D-047 | P-26 · aceptada con condiciones | Helper actual, propiedad de root, sudoers para un único ejecutable sin argumentos. Instalación y actualización solo desde una copia revisada en una ubicación protegida contra escrituras del operador y del agente. El procedimiento está en `docs/HANDOFF.md`. |
| D-048 | P-27 · aceptada con condiciones | El cliente construye el plan E6; el helper comprueba formato, integridad, ámbito y objetos permitidos, no toda la semántica E6 de forma independiente. El operador autorizado pertenece al modelo de confianza. |
| D-049 | P-28 · aceptada | Acreditar proceso y fijar el namespace por descriptor, rechazar el host y mostrar los procesos que comparten el filtro. La protección es del perímetro del namespace, no por proceso individual. |
| D-050 | P-29 · aceptada | Tabla propia y transacción validada. Solo conexiones nuevas salientes que cruzan el perímetro; no loopback ni conexiones establecidas. No se toca una tabla ajena. |
| D-051 | P-31 · aceptada | Laboratorio aislado sin NAT ni forwarding; fixture con hijo, puertos TCP/18080 y TCP/18443 y control externo. No acredita el comportamiento de un agente LLM real. |
| D-052 | P-32 · aceptada | Token de época, generación, revisión y digest; estado vinculado al namespace. `rebind` explícito, sin instalar reglas. No reconciliar contra otro namespace ni el host. |
| D-053 | P-33 · aceptada con condiciones | `request_id` ligado a la huella de la petición. Ventana de 500 entradas mutantes; las `accepted` no se descartan. Si no se sabe que un resultado antiguo sigue retenido, no reenviar a ciegas: conservar la petición y respuesta disponibles, consultar estado/recuperación y correlacionar el kernel, el token y el diario. Si no se puede atribuir el resultado, mantenerlo indeterminado y no abrir otra mutación desde la consola mientras siga sin resolver. Consultar el estado no acredita por sí solo el resultado histórico; nunca renovar token ni id para intentar resolver el envío original. |
| D-054 | P-34 · aceptada | Persistir `pending` antes de mutar y reconciliar interrupciones; distinguir restauración verificada de no verificada; rollback desde el historial efectivo, cleanup solo de objetos propios, restauración lógica del almacén sin tocar la red. Preservar tabla ajena y exponer versión y acciones de recuperación. |
| D-055 | P-35 · aceptada con condiciones | Registro operativo local persistente previo al envío, confirmación de un solo consumo y resolución explícita con la misma petición cuando sea seguro (D-053). No es un registro forense inmutable; ningún componente forense adicional entra en el MVP. |
| D-056 | P-36 · aceptada | Reconciliar agente, id, digest y plan; una revisión externa o discrepante no autoriza APPLY. |
| D-057 | P-37 · aceptada | «Bloqueo verificado» exige estado estable y coherente, timeout de agente e hijo, control externo conectado, contador creciente y línea base alcanzable. La decisión BLOCK no basta. |
| D-058 | P-38 · aceptada con condiciones | Solo administración local por operador confiable. Loopback, allowlist de hosts, CORS y XSRF reducen superficie, pero no autentican al operador ni aíslan frente a procesos locales. El transporte `userns-lab` es solo para laboratorio. |
| D-059 | P-39 · aceptada con condiciones | Identidad Abrigo completa para uso local; no se autoriza distribuir las texturas originales ni sus derivados sin derechos confirmados. Preparar cualquier distribución desde un árbol revisado con recursos propios o licenciados, sin incluir texturas privadas, HTML con Base64 ni capturas que las incorporen. La retirada de una rama futura no elimina las copias públicas anteriores. |
| D-060 | P-40 · aceptada | `restore` comprueba `expected_version` y `expected_head` dentro del mismo bloqueo; no descarta cambios de otra sesión en silencio. |

**P-30 queda sustituida**, no pendiente ni aprobada por separado. D-052, D-053 y D-054 consolidan
la recuperación de operaciones interrumpidas, rollback del historial efectivo, cleanup limitado a
objetos propios y su separación respecto a la restauración lógica de `PolicyStore`.

### Modelo de amenazas del MVP (D-047–D-050, D-058)

El MVP observa y controla tráfico de un namespace de laboratorio bajo un operador local confiable.
El administrador custodia la instalación y la configuración privilegiadas. La consola, el almacén
de políticas y el acceso autorizado al helper no constituyen una frontera entre procesos con las
mismas capacidades. No se afirma resistencia frente a un agente comprometido que pueda actuar con
la identidad, permisos o autoridad del operador.

### P-41 — Separar la autoridad del operador y del agente

**Estado:** propuesta pendiente, fuera de E9. Usuarios distintos para operador y agente controlado,
almacén de políticas inaccesible al agente, ninguna invocación del helper autorizada para el agente
y protección de la autoridad de enforcement, incluida la interfaz de administración. La aceptación
deberá demostrar que un proceso en el rol del agente no puede ejercer ni modificar esa autoridad.

---


## Resoluciones de E9 (2026-12-07)

Base: `main` en `4f5460695ef4c4e62d986fad499e6c83dd7053be` (merge de E8, CI verde: run
47844257373). Las decisiones siguientes **proceden del usuario** en el prompt de E9 (§4.3, §8)
o son consecuencia técnica directa y verificada; no se aprueba nada más.

| Decisión | Origen y resolución | Alcance, consecuencias y límites |
|---|---|---|
| D-061 | P-42 · aprobada en el prompt de E9 | **E9.1 forma parte de E9** y no se cierra E9 sin ella: instalación y arranque con un único comando documentado, consola en loopback como usuario ordinario, sin privilegios en la operación habitual. El siguiente ciclo es **E10** (publicación y defensa). |
| D-062 | P-43 · aprobada en el prompt de E9 (`CGROUPS_DONE`) | **cgroups v2 obligatorio en E9**, como identidad del grupo de procesos: unidades transitorias del gestor de usuario (`systemd-run --user --scope --collect --expand-environment=no`), sin privilegios nuevos, sin tocar permisos de `/sys/fs/cgroup`, sin cuotas de recursos y sin un segundo gestor del subárbol. Contrato versionado `schema_version: 1` (`docs/PROCESS_IDENTITY.md`). `--expand-environment=no` es obligatorio: sin él systemd expande variables y convierte `$$` en `$`, corrompiendo el argv del agente (defecto reproducido y corregido en E9). Requiere systemd ≥ 254; si falta, `UNSUPPORTED` y el producto sigue operando por namespace. |
| D-063 | P-44 · consecuencia de D-049 y D-062 | Los **network namespaces siguen siendo la frontera efectiva** de enforcement y **nftables el mecanismo de aplicación**. cgroups añade identidad de ejecución, no selectores nuevos: no se crean reglas por cgroup/PID, no se rellena el PID de los eventos Zeek y no se afirma que un cgroup permita bloquear un proceso concreto. Dos procesos del mismo namespace comparten perímetro aunque estén en scopes distintos. |
| D-064 | P-45 · consecuencia de D-051 y de §4.4 del prompt | La **demo pública** (`LAB_DEMO`) se genera localmente desde una captura real de laboratorio y vive en un directorio propio ignorado por Git; nunca se mezcla con el corpus privado, ni con sus manifiestos, etiquetas, métricas o inventario, y **no exige ML**: sin bundle compatible la demo funciona y lo dice. No se entrena un modelo para aparentar detección. |
| D-065 | P-46 · consecuencia de D-047 | El **instalador de un comando** prepara dependencias, entorno virtual, almacenes y datos de demo, y arranca Streamlit como usuario ordinario; no usa sudo, no aplica reglas y no modifica el firewall del host. La **preparación privilegiada del laboratorio** sigue siendo un paso administrativo separado desde un clon revisado bajo custodia de root (D-047, `docs/HANDOFF.md`). |
| D-066 | P-47 · reafirmación de la decisión estratégica del maestro §4 | El **ML conserva función complementaria**: informa la decisión, nunca invoca el firewall. **eBPF y la correlación eBPF–Zeek quedan reservados para AIGate v2**, junto con la atribución individual de conexiones a procesos; en E9 no se implementan ni se dejan dependencias, servicios vacíos ni APIs especulativas. |

**Reconciliación de propuestas (E9-C09).** P-26–P-40 están resueltas por D-047–D-060; P-30
sustituida. **P-41 sigue pendiente y fuera de E9**: separar la autoridad del operador y del
agente no se ha aprobado ni implementado. No se registra ninguna aprobación adicional: los
puntos que E9 no puede decidir por sí mismo se listan como pendientes en `docs/HANDOFF.md`.

## Tutoriales interactivos (E10, 2026-12-07)

| Decisión | Resolución | Alcance, consecuencias y límites |
|---|---|---|
| D-067 | Motor propio, sin dependencias nuevas | Se descartaron Driver.js, Shepherd.js y React Joyride: la consola no es una SPA con rutas propias y esas bibliotecas traerían un bundler y un tema ajenos al sistema visual «Abrigo». El motor son dos archivos (contenido declarativo + runtime) y usa los tokens CSS existentes. |
| D-068 | Contenido declarativo separado del motor | `tour_content.py` (inventario, registro de selectores, clics permitidos, 10 tutoriales/88 pasos) frente a `tour.py` (validación y montaje). Añadir un tutorial no toca el motor; la suite falla si un `id` se repite, un selector no es seguro o una funcionalidad del inventario queda sin cubrir. |
| D-069 | Runtime en iframe *same-origin* oculto | En Streamlit 1.67 se probaron las tres vías de JavaScript: `st.html(unsafe_allow_javascript=True)` descarta el `<script>` cuando el cuerpo es grande (la configuración no llegaba al DOM), `components.v1.html` está deprecado y `components.v2` exige un contrato de datos no documentado para este uso. El `st.iframe` de HTML propio (no deprecado, *same-origin* y con `allow-scripts`) aloja el runtime, que es idempotente y se reengancha por `MutationObserver`. |
| D-070 | Identificadores estables, nunca texto ni posición | Los objetivos se resuelven por `.st-key-<key>` (que Streamlit genera desde `key=`), `data-testid` estables y contenedores de key fija para widgets con clave dinámica. El runtime estampa `data-aigate-tour-target` para el resto del sistema y para las pruebas. Se añadieron `key=` a cinco desplegables y al botón de envío del editor (sin cambiar el diseño) para tener anclas fiables. |
| D-071 | Progreso en el navegador y tutoriales opcionales | Estados `not_started`, `in_progress`, `skipped` y `completed` en `localStorage` (no hay preferencias de usuario en el servidor). Un tutorial omitido o completado nunca se vuelve a ofrecer solo; se puede repetir desde el centro de ayuda. Ningún paso ejecuta acciones con efecto real: los únicos clics automáticos están en una lista blanca validada (abrir desplegables y diálogos, cambiar de pestaña o de vista). |

## Portabilidad a Windows (2026-12-08)

| Decisión | Resolución | Alcance, consecuencias y límites |
|---|---|---|
| D-072 | Un contrato de motor de enforcement, dos implementaciones | `aigate.enforcement.engine.Engine` (`pin`, `accredit`, `table`, `verify`, `check`, `install`, `ruleset_digest`, `authorized_caller`) con `NftEngine` (nftables) y `WfpEngine` (WFP). El núcleo `helper.Enforcer` conserva el estado, la idempotencia por `request_id`, el token ABA y la reconciliación sin ramas por plataforma: lo único que cambia es el motor. |
| D-073 | `TableState`/`Header`/`Entry` son formas de datos, no de nftables | El planificador tipado de `nft.py` se reutiliza en Windows para que la consola, el plan y las huellas sean idénticos; el motor solo traduce, aplica y verifica. |
| D-074 | El ámbito es una cadena opaca en el estado | `binding.netns_id` guarda el inodo del namespace en Linux y `sid:<SID>` en Windows: el formato 2 del estado y su migración no cambian. |
| D-075 | WFP con identidad de seguridad dedicada, no por Job Object | WFP no filtra por Job Object; el ámbito es el SID de una cuenta local dedicada. Job Objects agrupa procesos y da la identidad de ejecución (pid + instante de creación); ambas identidades se mantienen separadas. |
| D-076 | Whitelist = `PERMIT` con `CLEAR_ACTION_RIGHT` y peso mayor | Las entradas `accept` anulan solo los bloqueos propios de AIGate dentro de su sublayer; nunca protecciones de terceros. Un selector no representable se rechaza, no se amplía. |
| D-077 | Observación por tabla de conexiones + ETW, no consumidor ETW nativo | `GetExtendedTcpTable` da proceso ↔ conexión sin privilegios ni componente nativo; el ETW se importa como evidencia. La atribución ambigua queda **desconocida**. |
| D-078 | Captura con Pktmon y procesamiento Zeek offline; `pcap2conn` como alternativa | Sin driver propio. Si Zeek no está, `pcap2conn` genera un `conn.log` que el parser existente lee con la misma semántica. |
| D-079 | Helper Windows por Named Pipe con ACL explícita y SID re-comprobado | La consola sigue sin privilegios; no hay ejecución de comandos ni argumentos libres. Se reutiliza el contrato JSON del helper de Linux. |
| D-080 | Bloqueos de fichero y primitivas del sistema en `aigate.platform` | `fcntl`/`msvcrt`, `fsync` de directorio, instante de creación, elevación y confianza en un fichero en una sola implementación; almacén de políticas, diario y cerrojo del helper dejan de importar `fcntl`. |

## Operación de un solo punto de entrada (2026-12-10)

Estas decisiones **proceden del encargo del operador** y modifican, en lo incompatible, la interfaz
operativa anterior (D-065 y el contrato de arranque de E10). No cambian el modelo de amenazas, el
contrato del helper ni la semántica del motor de políticas.

| Decisión | Resolución | Alcance, consecuencias y límites |
|---|---|---|
| D-081 | **Un único punto de entrada administrativo: `linux-aigate.sh`** (`up --user`, `down`, `update`, `shell`, `status`, `verify`). Sustituye a D-065 en lo incompatible: la preparación privilegiada deja de ser un paso manual separado para el operador y pasa a ser una fase interna del mismo producto | El operador no ejecuta `scripts/linux-launcher.sh`, `enforcer_install.sh` ni `lab_setup.sh`; siguen existiendo y se reutilizan. La consola, los agentes, `pip`, `npm` y las herramientas de desarrollo se ejecutan **siempre** como el usuario autorizado (nunca root); `root` solo prepara lo privilegiado. `scripts/linux-launcher.sh` gana `--prepare` (uso interno). Sin variantes (`up --lab`, `lab up`, `agent -- …`, `update --ref`): el laboratorio, el enforcement y la consola son un único producto |
| D-082 | **Frontera de confianza de D-047 conservada y automatizada**, no eliminada | El origen de las actualizaciones es una constante del producto (no se lee del checkout invocador y no se acepta por parámetro); `origin/main` se resuelve **una sola vez** por operación; el clon se hace en *staging* y se verifica antes de ejecutarse (mismo `HEAD`, árbol limpio, todo de root, sin enlaces, sin escritura para grupo u otros, `umask 022`, sintaxis de todos los `*.sh` y `*.py`); la activación es un puntero atómico y la revisión anterior se conserva para revertir. La autorización administrativa que una rama remota no puede dar se pide **en la misma invocación** de `update` (resumen de revisión anterior, nueva y componentes afectados; sin terminal no se aplica nada). Límite declarado: el bootstrap de la primera instalación ejecuta código de `main` antes de poder revisarlo con `status`/`update`; es el momento de establecimiento de confianza y está documentado |
| D-083 | **Estado operativo explícito, exclusión mutua y recuperación por observación** | `STOPPED`, `STARTING`, `RUNNING`, `STOPPING`, `UPDATING`, `DEGRADED`, `FAILED` en `/opt/aigate/state/state.json`, con `flock` sobre `admin.lock` durante toda la operación. Los estados transitorios no sobreviven al proceso: el siguiente comando los detecta (el *lock* se libera al morir) y reconcilia con lo observado. PIDs con `starttime` (nunca un PID suelto), namespace por `dev:ino`, laboratorio por su tabla testigo, consola por intérprete + módulo + puerto. `up` revierte solo lo que creó; `down` desmonta en orden (consola → enforcement → laboratorio → cgroups → helper → volátil) y **aborta** si hay una operación de enforcement sin resolver, para no destruir la evidencia. `down` no desinstala: conserva código, dependencias, revisiones, políticas, historiales, evidencias, datos y modelos |
| D-084 | **`verify` reutiliza la verificación independiente y no muta nada**; se distinguen simulación, decisión, aplicación, bloqueo verificado y recuperación | `verify` ejecuta la verificación de la consola (`verification.run`, vía `scripts/lab_demo.py verify`): seis flujos (agente, hijo y control externo contra los dos puertos fijos), expectativa derivada de la revisión efectiva y del motor, contadores y preservación de lo ajeno, sin aplicar, restaurar ni eliminar políticas. Con revisión efectiva manda «bloqueo verificado» (timeout + contador + control externo); sin ella, la comprobación es que los seis flujos funcionan en condiciones de laboratorio. El ciclo completo aplicar → bloquear → revertir sigue siendo `scripts/lab_demo.py run` en un entorno autorizado. La conectividad real se documenta y se comprueba como `LAB_ONLY` (D-051: sin NAT ni forwarding) y **no se deduce del éxito de un cliente de IA**; P-41 sigue fuera de alcance |

## Egreso del laboratorio (2026-12-10)

| Decisión | Resolución | Alcance, consecuencias y límites |
|---|---|---|
| D-085 | **El laboratorio tiene salida a Internet** (a petición del operador). Sustituye la parte incompatible de D-051: el namespace `aigate-e7` gana ruta por defecto, `resolv.conf` propio (resolutores del host que no sean loopback, con reserva `1.1.1.1`/`9.9.9.9`), ICMP sin privilegios para el gid del agente (`net.ipv4.ping_group_range`, propiedad del namespace) y NAT acotado en el host con tabla propia `inet aigate_e7` + `ip_forward=1` (valor previo guardado y restaurado por `down`) | El perímetro **sigue siendo el namespace** y nftables el mecanismo (D-050/D-063), pero ahora el tráfico de Internet también cruza el perímetro y queda sujeto a `inet aigate_policy`: lo que se bloquea es lo que dice la regla, no «todo». No se reenvía a direcciones privadas (10/8, 172.16/12, 192.168/16, 127/8, 169.254/16): el agente sale a Internet, **no** a la LAN del host ni a sus servicios internos. Los sockets raw (`tcpdump`, `nmap -sS`) siguen sin estar disponibles: el agente no recibe capacidades. `down` revierte tabla, `ip_forward`, `/etc/netns/aigate-e7` y el estado host-side. Acreditación pendiente: el cliente de IA real ya puede probarse dentro del perímetro (desaparece el bloqueo de `docs/VALIDATION.md` §6), pero no se afirma nada hasta medirlo |

## Probabilidad informativa del clasificador en la consola (2026-12-10)

| Decisión | Resolución | Alcance, consecuencias y límites |
|---|---|---|
| D-086 | **La probabilidad de la clase `agent-like` se calcula siempre y se muestra; no decide.** Las tablas de Tráfico y Simulación publican la columna «Prob. IA (ML)» con el score real del bundle del servidor (dos decimales) para todo flujo con las once features del artefacto, y `N/D` con el motivo real cuando no se puede inferir | La inferencia se ejecuta sin conmutador manual: desaparece el interruptor «Evidencia ML» y sus avisos. **Dos caminos separados por diseño**: el motor de políticas solo ve el clasificador si el operador lo declara en la petición (`kind: ml`, ALERT/REVIEW, D-039) — así activar la columna no altera ninguna decisión, regla ganadora, alerta, revisión ni resultado de simulación — y la columna bebe de `api.ml_probability`, que reutiliza el cargador, las validaciones y el esquema de features. El mismo flujo con las mismas features obtiene el mismo número en las dos vistas porque es el mismo cálculo por `event_id`. Sin bundle, incompatible o sin features, la consola sigue monitorizando, simulando y aplicando (D-064). No reentrena, no inventa valores y no toca nftables/WFP |

## Bloqueo por nombre en el resolutor del perímetro (2026-12-11)

| Decisión | Resolución | Alcance, consecuencias y límites |
|---|---|---|
| D-087 | **Una regla BLACKLIST cuyo único selector es el nombre se hace cumplir en la resolución.** El namespace deja de resolver contra resolutores externos: su `resolv.conf` apunta al resolutor del perímetro (`10.203.7.1:53`, `aigate.enforcement.dnsguard`, raíz, en el lado host del veth), que reenvía las consultas y responde `NXDOMAIN` a los nombres bloqueados por la revisión efectiva, publicados por el helper en `<state_dir>/<agente>.dns`. `inet aigate_policy` permite DNS solo hacia ese resolutor y descarta `53`/`853` al resto, **después** de las reglas del operador | `domain` deja de ser «solo monitorización» **en ese caso exacto**: con destino, puerto, protocolo, categoría o ML en la misma regla sigue en `monitor_only`, porque el resolutor bloquearía el nombre en todo (ampliar el efecto, D-076). Bloquea la **resolución**, no la conexión: no cubre IP literal, `curl --resolve`, DoH con IP fija ni DNS ya cacheado; el intento queda en el diario del resolutor, no como flujo del kernel. Fallo cerrado: sin resolutor, el namespace no resuelve. Arreglo previsto: inspección SNI sin MITM (eBPF/NFQUEUE, v2 por D-066), egreso por lista blanca de nombres resueltos (sets con TTL) y, con (1), `domain` + puerto como selector representable (`docs/POLICY.md` §5.1) |

## Decisiones pendientes

Estas decisiones **no** se han tomado y requieren revisión o aprobación:

1. **Artefactos:** decidir si se añaden patrones para `*.joblib`, `*.pkl`, `reports/` y `artifacts/` cuando existan esas rutas.
2. **Lockfile:** valorar hashes de integridad si el proyecto crece; no es necesario para el MVP actual.
3. **ISCXVPN2016:** el dataset ya está en manos del usuario y no se versiona. No entra en la Entrega 3; cuando entre, usará exactamente el mismo pipeline Zeek/features y se guardará en `data/external/` (ignorado por Git).
4. **Controles sin cliente:** `N-01` a `N-05` y `N-07` no declaran `agent_client` (25 manifiestos con `agent_client_not_recorded_structured`); solo `N-06` lo recoge ahora, y 3 de sus 8 sesiones lo infieren del método documentado.

---

## Resumen de decisiones aceptadas

| ID | Decisión |
|---|---|
| D-001 | Kali Linux Rolling como entorno real, documentando la desviación respecto a Ubuntu 24.04. |
| D-002 | Python 3.14.8 aislado en `.venv`. |
| D-003 | Separación de dependencias de ejecución (`requirements.txt`) y desarrollo (`requirements-dev.txt`). |
| D-004 | `pyproject.toml` con dependencias estáticas, extras de desarrollo, build, pytest y Ruff. |
| D-005 | Zeek 9.0.1 desde el repositorio oficial, evitando el paquete incompatible de Kali. |
| D-006 | Estructura `src/aigate/` con paquetes importables y separación capture/features/models/policy/enforcement. |
| D-007 | Separación de datos raw, processed, external, interim y manifests. |
| D-008 | Protección de PCAP, datasets, modelos y secretos mediante `.gitignore` y pre-commit. |
| D-009 | pytest, Ruff, pre-commit y CI como controles de calidad automatizados. |
| D-010 | Documentación persistente y cierre honesto del estado. |
| D-011 | Makefile como interfaz única de tareas de desarrollo. |
| D-012 | Tests de infraestructura para verificar el esqueleto del repositorio. |
| D-013 | Codex CLI, Claude Code y OpenCode/DeepSeek como clientes; uso confirmado por el usuario. |
| D-014 | Un netns + veth por sesión y captura en el extremo host, snaplen completo y sin BPF. |
| D-015 | DNS público por namespace e IPv6 desactivado solo dentro del namespace. |
| D-016 | 27 sesiones positivas, 7 controles negativos y etiqueta `CLIENT_RUNTIME_IDLE` para el cliente inactivo. |
| D-017 | Etiquetado de sesión y procedencia de flujo; MCP iniciado por el agente es `AGENT_TOOL_MCP`. |
| D-018 | Manifiesto YAML v1 validado con JSON Schema y `jsonschema`. |
| D-019 | ISCXVPN2016 (Non-VPN) como dataset externo de referencia; P-09 rechazada. |
| D-020 | PCAP privado; publicación limitada a agregados y manifiestos saneados. |
| D-021 | Conservar OpenCode Go y la API directa de DeepSeek como rutas separadas. |
| D-022 | Manifiesto v2 como contrato único para agentes, controles y pilotos; v1 congelado. |
| D-023 | Identidad de modelo y servicio de red son conceptos independientes; la red no reescribe el proveedor. |
| D-024 | DeepSeek-V4.1-Flash por API directa y por OpenCode Go: mismo modelo, dos rutas de acceso. |
| D-025 | Frontera de features por allowlist; identificadores raw solo como representación transitoria. |
| D-026 | Unidad de aprendizaje: flujo de `conn.log` con contexto retrospectivo de 60 s. |
| D-027 | Independencia experimental por sesión; `groups = session_id`, sin división de sesiones. |
| D-028 | Procedencia de flujo materializada, exhaustiva y excluida del clasificador. |
| D-029 | Inventario como único punto de entrada de selección; prohibido globear `data/processed/`. |
| D-030 | El desbalance se corrige con sesiones independientes, no con duplicación ni remuestreo. |
| D-031 | `HUMAN_REFERENCE` admite automatización decidida por el operador, con la limitación declarada. |
| D-032 | `BACKGROUND_NOISE` se queda con una sola sesión válida y la escasez se declara; no se fabrica ruido. |
| D-033 | Ventana cerrada `[t-60 s, t]` con empates simétricos y salida alineada con el orden de `conn.log`. |
| D-034 | Dirección como QA respecto a un perímetro configurable; por defecto `10.203.1.2/32` (perspectiva del agente). |
| D-035 | Artefacto privado de tres ficheros, atómico, con huellas y destinos de salida validados. |
| D-036 | Los 21 flujos de enlace se conservan en E4; sensibilidad separada en E5. |
| D-037 | Pesos `1/flujos de la sesión` (media 1) en el modelo canónico. |
| D-038 | Sin filtro de flujos de enlace tras la sensibilidad de E5. |
| D-039 | La predicción ML solo produce `ALERT`/`REVIEW`; nunca `BLOCK` ni `ALLOW` frente a reglas deterministas. |
| D-040 | El grupo A de D-036 son solicitudes de router ICMPv6 (tipo 133), no anuncios. |
| D-041 | Precedencia por nivel; dentro del nivel, `priority` y luego `id`; la prioridad no cruza niveles; `overridden` muestra las perdedoras. |
| D-042 | Selectores coincidente/incompatible/desconocido; REVIEW solo si la duda cambia bloquear↔dejar pasar o puede activar una regla REVIEW; ALLOW↔ALERT conserva la decisión y registra la duda. |
| D-043 | `historical` exige manifiesto de la misma sesión con punto de observación y perímetro, y fila coherente (`outbound`/`inbound`). |
| D-044 | Traducción a nftables solo de destino, protocolo, puerto y salida; bloqueo en conflicto con excepción no representable excluido del plan; plan ≠ autorización. |
| D-045 | Almacén JSON con `flock`; ruta `--store` / `$AIGATE_POLICY_STORE` / `var/policy`; guardar sin cambios = `unchanged` (CLI: código 2). |
| D-046 | Dominio exacto o `*.base` a cualquier profundidad sin el apex; SNI y Host separados; discrepancia → desconocido. |
