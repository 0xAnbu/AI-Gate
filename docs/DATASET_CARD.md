# AIGate Dataset Card

## Cobertura comprobada

La recogida principal del 1 de diciembre de 2026 contiene **36 sesiones
positivas aceptadas**. Son cuatro rutas, tres escenarios y tres repeticiones
por combinación. Codex, Claude Code y OpenCode Go aportan las 27 sesiones de
la matriz base. La API directa de DeepSeek añade nueve comparativas.

| Escenario | Tarea | Sesiones | Conexiones Zeek | DNS | TLS | HTTP |
|---|---|---:|---:|---:|---:|---:|
| F1 | Resumir un fichero local | 12 | 205 | 129 | 105 | 0 |
| F2 | Corregir un módulo y ejecutar sus tests | 12 | 224 | 157 | 115 | 0 |
| F3 | Consultar un fixture HTTP local y calcular la media | 12 | 207 | 123 | 100 | 14 |
| **Total** | | **36** | **636** | **409** | **320** | **14** |

| Ruta | Sesiones | Conexiones Zeek | DNS | TLS | HTTP |
|---|---:|---:|---:|---:|---:|
| Codex | 9 | 312 | 311 | 152 | 4 |
| Claude Code | 9 | 154 | 53 | 98 | 3 |
| OpenCode Go | 9 | 80 | 18 | 29 | 3 |
| OpenCode con API directa de DeepSeek | 9 | 90 | 27 | 41 | 4 |

Los recuentos se obtuvieron con Zeek 9.0.1 sobre los PCAP de la veth, con
`-C` por los avisos de checksum observados en el piloto. Una conexión
puede contribuir a más de un log.

## Calidad y exclusiones

- Los 36 PCAP coinciden con el SHA-256 de sus manifiestos. Suman 30.990
  paquetes, con entre 443 y 2.108 por sesión. Las ejecuciones terminaron
  con código `0`, sin timeout ni anomalías registradas.
- Dentro de cada familia coinciden los hashes de prompt y fixture. Las
  12 sesiones F2 pasaron sus cuatro tests. Las 12 sesiones F3 registraron
  HTTP a `/data` y entregaron la media esperada.
- Zeek observó el destino TLS esperado en las 36 sesiones. OpenCode informó
  `step-5` en Go y `deepseek-flash` en la ruta directa. El PCAP de Go observa
  el gateway. La identidad del proveedor aguas arriba no se deduce del SNI.
- Los ocho manifiestos del piloto quedan fuera de la matriz principal.
  Tres corresponden a fallos de DNS y cinco a la validación del pipeline.
- ISCXVPN2016 Non-VPN sigue pendiente de obtención. Las tablas cubren
  exclusivamente capturas propias.

## Controles negativos

Ocho controles completos tienen PCAP con SHA-256 verificado y procedencia
registrada. `tcpdump` informó cero descartes del kernel en los ocho.

| Control | Procedencia | Paquetes | Conexiones Zeek | DNS | TLS | HTTP |
|---|---|---:|---:|---:|---:|---:|
| N-01 | Namespace en reposo | 4 | 3 | 0 | 0 | 0 |
| N-02 | Consultas DNS con dig | 13 | 5 | 4 | 0 | 0 |
| N-03 | Handshakes TLS con OpenSSL | 83 | 8 | 4 | 4 | 0 |
| N-04 | Script convencional con curl y Python | 24 | 2 | 0 | 0 | 2 |
| N-05 | Operador ejecuta las mismas operaciones | 24 | 2 | 0 | 0 | 2 |
| N-06 | Codex en reposo | 132 | 9 | 6 | 3 | 0 |
| N-06 | Claude Code en reposo | 7.284 | 49 | 15 | 21 | 0 |
| N-06 | OpenCode en reposo | 533 | 13 | 4 | 4 | 0 |
| **Total** | | **8.097** | **91** | **33** | **32** | **4** |

N-01 registró actividad ICMPv6 en la veth. N-03 estableció TLS con los
cuatro destinos previstos. N-04 y N-05 produjeron dos peticiones a
`/data` con código HTTP 200 cada uno. Su procedencia se conoce por el
procedimiento de generación. Las peticiones observadas son equivalentes
a ese nivel.

Claude Code en reposo abrió conexiones TLS a `api.anthropic.com` y a
servicios auxiliares. La actividad durante N-06 muestra que el volumen
o el destino del tráfico por sí solos son insuficientes para identificar
una tarea de agente. Esta observación procede de una sola sesión por
cliente en modo reposo.

Se excluyó un intento de N-06 con cero paquetes y sin metadatos de cierre.
N-07 es opcional y no figura en el inventario.

## Etiquetado y evaluación

La unidad independiente es la **sesión**. Los 727 registros de conexiones proceden de 44 ejecuciones. Los positivos
tienen tres repeticiones por combinación de ruta y escenario. Los controles
tienen una sesión por condición observada. La procedencia se documenta con las reglas v1 de captura. TLS cifra
la carga y un gateway compartido puede servir varias funciones.

Para evaluar el modelo, agrupa los flujos por `session_id` y mantén cada
sesión en una sola partición. Conserva los pilotos fuera de la evaluación
principal. Excluye de los predictores IP, puertos, SNI, nombres de dominio,
ID de sesión y timestamps absolutos. La muestra sirve para una prueba de
concepto. Reporta los falsos positivos por condición y declara la escasez
de repeticiones en los controles al interpretar los resultados.

## Archivos y publicación

Los PCAP y registros Zeek crudos permanecen privados. Los manifiestos
locales guardan el hash y la procedencia. El inventario por sesión está en
`data/processed/dataset_sessions.tsv`. Para publicación se usan tablas
agregadas y manifiestos saneados.
