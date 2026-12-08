"""Casos de uso de la consola, sin Streamlit ni FastAPI.

Cada módulo cubre una responsabilidad y solo depende del dominio
(``aigate.policy``, ``aigate.enforcement``, ``aigate.execution``, ``aigate.features``),
de la costura de plataforma (``aigate.platform``) y de la configuración del servidor:

``sources``
    Fuentes de tráfico que el servidor declara (fixture, subida, replay) y sus límites.
``traffic``
    Carga del tráfico, MONITOR, agregación, filtros de dominio y replay.
``simulation``
    SIMULATE del borrador e identidad de la simulación (detección de resultados obsoletos).
``revisions``
    Identidad de revisión y correlación con la revisión efectiva del helper (C05).
``operations``
    Registro persistente de confirmaciones y operaciones de red (E8, C03/C04).
``execution``
    Contexto de ejecución y precondiciones para mutar la red (E9, G.1).
``verification``
    Verificación independiente de conectividad (E8, C06).

La composición de todos ellos en un objeto único la hace :mod:`aigate.application.facade`.
"""

from __future__ import annotations

__all__: list[str] = []
