"""Puertos de la capa de aplicación.

Hoy esta capa **no necesita puertos propios** y este módulo lo deja escrito en lugar de
inventar abstracciones que nadie inyecta:

* el transporte del helper ya es un puerto del dominio:
  :class:`aigate.enforcement.client.Transport` (``call(request) -> response``), y sus
  implementaciones (``SudoTransport``, ``LocalTransport``, el named pipe de Windows) las
  elige la configuración del servidor en :mod:`aigate.application.config`;
* el reloj y el almacén del journal ya se inyectan como dependencias explícitas: un
  ``Callable[[], float]`` en :class:`aigate.application.services.operations.Journal` y una
  raíz de directorio en su constructor (ver ``ops_clock``/``Journal(root, clock)``);
* el almacén de políticas es ``aigate.policy.store.PolicyStore``, que ya es independiente de
  la interfaz y recibe su raíz por constructor.

Cuando una interfaz nueva necesite sustituir alguno de esos colaboradores se declarará aquí
un ``Protocol`` mínimo y se inyectará desde :mod:`aigate.application.facade`; declararlo antes
de que exista un consumidor solo añadiría una capa que nada usa.
"""

from __future__ import annotations

__all__: list[str] = []
