"""Capa HTTP: contrato versionado, esquemas y seguridad local.

No contiene lógica de negocio: valida la petición, delega en
``aigate.application`` y traduce el resultado al contrato.
"""

from .app import create_app

__all__ = ["create_app"]
