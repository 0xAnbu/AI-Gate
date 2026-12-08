"""Adaptador de compatibilidad del comando ``python -m aigate.dashboard``.

La consola Streamlit se retiró cuando la consola React alcanzó la paridad. Este
módulo conserva el comando que usan los launchers, el `Makefile` y los scripts
publicados, sin mantener una segunda interfaz ni una segunda lógica: delega en el
servidor único (API versionada + frontend compilado) que ya servía `aigate.api`.
"""

from aigate.api.__main__ import (  # noqa: F401 - reexportado por compatibilidad
    DEFAULT_ADDRESS,
    DEFAULT_PORT,
    build_parser,
    main,
)

__all__ = ["DEFAULT_ADDRESS", "DEFAULT_PORT", "build_parser", "main"]


if __name__ == "__main__":  # pragma: no cover - entrada de proceso
    raise SystemExit(main())
