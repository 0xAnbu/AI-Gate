"""Capa de aplicación: casos de uso independientes de la interfaz y del transporte.

Reglas de dependencia (spec #11):

* esta capa no importa FastAPI, Starlette ni Streamlit;
* puede importar el dominio (``aigate.policy``, ``aigate.enforcement``,
  ``aigate.execution``, ``aigate.models``, ``aigate.features``) y la costura de
  plataforma (``aigate.platform``);
* la infraestructura concreta (ficheros, sockets, procesos) entra por puertos.
"""

from .capabilities import CAPABILITY_STATES, Capability, capability_report

__all__ = ["CAPABILITY_STATES", "Capability", "capability_report"]
