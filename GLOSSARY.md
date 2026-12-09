# AIGate — glosario del dominio

Vocabulario del gateway de seguridad de red y de su consola: qué es cada pieza, qué límites tiene y qué palabra
usamos para nombrarla. No describe cómo está implementado nada.

## Superficie

**Consola**:
La interfaz web desde la que un operador observa el tráfico, prepara y aplica política, y verifica bloqueos. Es la
única interfaz del producto.
_Avoid_: dashboard, panel, UI, frontend, pantalla de administración

**Consola ordinaria**:
La consola arrancada sin laboratorio ni helper: observa y simula, pero no aplica ni verifica.
_Avoid_: modo producción, modo real

**Demo pública**:
El conjunto de datos sintético y publicable sobre el que la consola muestra tráfico sin tocar la red ni el corpus
privado.
_Avoid_: datos de ejemplo, fixtures, seed

**Modo simulado**:
Ejecución de la consola contra respuestas preparadas, sin backend ni laboratorio, para desarrollar la interfaz.
Nunca acredita comportamiento del producto.
_Avoid_: modo mock, modo falso, modo test

**Plataforma**:
El sistema operativo sobre el que corre el producto (Linux o Windows), con sus capacidades propias.
_Avoid_: SO, sistema, host

## Laboratorio y ejecución

**Laboratorio autorizado**:
Entorno aislado y declarado donde se pueden ejecutar operaciones reales de red sin afectar a nadie más. Fuera de él,
la consola no aplica ni verifica.
_Avoid_: sandbox, entorno de pruebas, staging

**Laboratorio userns**:
Laboratorio no privilegiado que usa un espacio de nombres de usuario y de red propio: kernel y cortafuegos reales,
sin permisos de administrador.
_Avoid_: laboratorio falso, emulación, mock del kernel

**Agente del laboratorio**:
El proceso que representa al operador dentro del laboratorio y cuya identidad viva se exige para operar. Si no está,
no hay operación ni verificación posible.
_Avoid_: daemon, servicio, cliente

**Helper**:
El programa privilegiado, instalado por administración, que ejecuta el cambio de cortafuegos en nombre del usuario
autorizado. Es la autoridad del lado del sistema.
_Avoid_: agente, servicio, plugin, root daemon

**Transporte**:
El camino por el que la consola habla con quien ejecuta el cambio: el helper privilegiado o el núcleo del laboratorio
userns.
_Avoid_: conexión, canal, driver

**Identidad acreditada**:
La constatación de que el agente que pide un cambio es el mismo proceso, en el mismo ámbito, que fue autorizado antes.
_Avoid_: sesión, login, autenticación

## Red, ámbito y datos

**Ámbito**:
La porción de red y el agente a los que una política o una operación se refieren.
_Avoid_: scope, target, objetivo

**Perímetro**:
El límite de red vigilado por el agente, por donde entra y sale el tráfico que la consola evalúa.
_Avoid_: frontera, borde, interfaz

**Evento**:
Un intercambio de tráfico observado y descrito con su origen, destino, transporte y momento.
_Avoid_: paquete, conexión, registro, log

**Evidencia de tráfico**:
El conjunto de eventos sobre el que se evalúa una política, con su procedencia declarada.
_Avoid_: dataset, corpus, captura (cuando se habla de lo evaluado)

**Fuente**:
El origen de eventos que el operador elige para trabajar; tiene identidad propia y determina qué se puede afirmar.
_Avoid_: fichero, upload, dataset

**Corpus**:
La colección privada de capturas del laboratorio, no redistribuible, de la que se derivan fuentes y modelos.
_Avoid_: dataset público, datos

**Captura**:
El acto y el resultado de tomar tráfico real en el laboratorio para convertirlo en eventos.
_Avoid_: sniffing, dump, grabación

## Política

**Política**:
El conjunto de reglas vigentes que decide qué tráfico se permite, se bloquea o se exceptúa.
_Avoid_: configuración, firewall rules, normativa

**Regla**:
Una condición con una acción (permitir, bloquear o marcar para el modelo) y un motivo que se muestra en cada decisión.
_Avoid_: entrada, item, filtro

**Borrador**:
La versión de la política que el operador está editando y que todavía no ha sido guardada como revisión.
_Avoid_: draft, cambios pendientes, working copy

**Revisión**:
Una política guardada, identificada por su contenido, que puede compararse, previsualizarse y restaurarse.
_Avoid_: versión, snapshot, commit

**Revisión efectiva**:
La revisión que de verdad está en vigor en el ámbito en este momento, distinta de la que la consola muestra como base.
_Avoid_: HEAD, revisión actual, estado real

**Almacén de políticas**:
El único lugar donde viven reglas, borradores y revisiones; no hay una segunda copia con autoridad.
_Avoid_: base de datos, policy store, repositorio

**Decisión**:
El resultado de evaluar un evento contra la política: acción aplicada, regla responsable y motivo.
_Avoid_: veredicto, resultado, salida

**Simulación**:
La comparación de una política candidata con su base sobre los mismos eventos, sin tocar la red.
_Avoid_: dry run, prueba, test

**Plan**:
La traducción de una política a lo que el cortafuegos ejecutaría, incluidas las reglas que no se pueden traducir.
_Avoid_: diff, cambios, comandos

**Previsualización**:
La presentación del plan al operador antes de confirmarlo.
_Avoid_: preview, confirmación, resumen

## Ejecución del cambio

**Operación**:
Una acción autorizada y trazable sobre el cortafuegos: aplicar, revertir, limpiar o revincular. Tiene identidad
propia y un desenlace único.
_Avoid_: job, tarea, trabajo, transacción

**Aplicar (APPLY)**:
Instalar una revisión guardada en el ámbito, sustituyendo lo que hubiera.
_Avoid_: deploy, push, commit

**Revertir (rollback)**:
Volver a la revisión anterior a la última aplicación.
_Avoid_: deshacer, undo, restaurar (cuando se habla de la red)

**Limpiar (cleanup)**:
Retirar por completo lo que el producto instaló en el ámbito.
_Avoid_: purgar, reset, borrar

**Revincular (rebind)**:
Volver a atar el agente a un perímetro que cambió, sin reaplicar política.
_Avoid_: reconectar, reattach, rebind

**Confirmación**:
El acto explícito del operador que autoriza una operación concreta, con el contexto que se le mostró. Caduca.
_Avoid_: aceptar, ok, aprobación

**Generación**:
La marca que distingue cada preparación de una operación; una confirmación de otra generación no sirve.
_Avoid_: token, versión, nonce

**Diario**:
El registro ordenado de operaciones y desenlaces, con su evidencia, que permite reconstruir qué pasó.
_Avoid_: journal, log, historial de auditoría

**Desenlace desconocido**:
El estado de una operación cuyo resultado no se pudo conocer. No se reintenta ni se reenvía con otra identidad.
_Avoid_: error, fallo, timeout

**Resolución**:
La acción explícita del operador que cierra una operación de desenlace desconocido tras averiguar qué ocurrió.
_Avoid_: reintento, reconciliación automática, recuperación (cuando la decide una persona)

**Recuperación**:
El estado del ámbito que impide operar con garantías hasta que se corrige, y la operación que lo corrige.
_Avoid_: error de estado, aviso, warning

## Verificación y evidencia

**Verificación**:
La comprobación independiente, contra la red real, de si una política está de verdad bloqueando lo que dice bloquear.
_Avoid_: test, comprobación, chequeo, health check

**Veredicto**:
El resultado de una verificación: bloqueo verificado, bloqueo no verificado, excepción verificada o inconcluso.
_Avoid_: resultado, estado, OK

**Evidencia**:
El registro de una verificación con lo que se observó, no con lo que se esperaba.
_Avoid_: log, informe, prueba

**Evidencia determinista**:
La que procede de reglas y de la política evaluada, reproducible sin modelo.
_Avoid_: evidencia dura, evidencia de red

**Evidencia ML**:
La que procede del clasificador sobre un evento, con su clase, puntuación y umbral.
_Avoid_: score, predicción, IA

**Vigencia**:
Si una evidencia corresponde al estado actual del ámbito o quedó atrás.
_Avoid_: frescura, validez, caducidad

**Incertidumbre declarada**:
La afirmación explícita de que no se puede acreditar un bloqueo, con su motivo. Nunca se sustituye por un «correcto».
_Avoid_: desconocido, n/a, pendiente

**Huella**:
La identidad del contenido de una fuente, una revisión o un modelo, que permite saber si dos resultados comparan lo
mismo.
_Avoid_: hash, checksum, digest, firma

## Evaluación y modelo

**MONITOR**:
La evaluación de la política vigente sobre los eventos de una fuente, evento a evento.
_Avoid_: análisis, escaneo, evaluación

**SIMULATE**:
La comparación de dos revisiones sobre los mismos eventos para ver qué cambiaría.
_Avoid_: simulación (cuando se habla del resultado), diff

**Modelo**:
El clasificador entrenado que propone una clase para un evento; complementa a las reglas, no las sustituye.
_Avoid_: IA, ML, clasificador (cuando se habla del artefacto)

**Paquete de modelo**:
El artefacto con el modelo y los metadatos que lo hacen utilizable y comprobable.
_Avoid_: bundle, pesos, artefacto

## Capacidades

**Capacidad**:
Algo que el producto puede hacer en esta plataforma, declarado con uno de cinco estados y su motivo.
_Avoid_: función, feature, requisito

**Implementada**: existe en el producto y se usa.
**Disponible**: existe y la plataforma la permite ahora.
**No disponible**: existe pero falta algo en el entorno para poder usarla.
**No soportada**: esta plataforma no la ofrece.
**No validada**: existe pero no se ha podido acreditar en esta plataforma.

## Tutoriales

**Recorrido**:
Una secuencia guiada de pasos que enseña un flujo completo de la consola.
_Avoid_: tour, onboarding, guía

**Paso**:
Un momento de un recorrido: un texto y, normalmente, un objetivo señalado en pantalla.
_Avoid_: slide, pantalla, capítulo

**Objetivo**:
El elemento real de la consola que un paso resalta. Si no existe, el recorrido falla en lugar de improvisar.
_Avoid_: target, anclaje, selector
