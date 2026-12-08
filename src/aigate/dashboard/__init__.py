"""Adaptador de compatibilidad del comando histórico de la consola.

La consola vive en `aigate.api` (servidor único) y en `frontend/` (React). Este
paquete existe solo para que `python -m aigate.dashboard` y los scripts que lo
invocan sigan funcionando sin mantener una segunda interfaz.
"""

__all__: list[str] = []
