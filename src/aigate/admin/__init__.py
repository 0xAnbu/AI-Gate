"""Orquestador administrativo del ciclo de vida de AIGate (Linux, solo root).

Este paquete no es parte del producto que sirve la consola: es la herramienta del administrador
que instala, actualiza, diagnostica, verifica y desmonta el producto. Sus restricciones son
distintas a las del resto de ``aigate`` y explican su forma:

* **solo biblioteca estándar** — se ejecuta con ``/usr/bin/python3 -IB`` desde una copia de root
  bajo ``/opt`` (``linux-aigate.sh``), igual que el helper de enforcement, así que no puede
  importar nada del ``.venv`` del operador ni del árbol del agente;
* **solo root** — cada comando comprueba que el invocador es root real (no un user namespace) y
  que la copia desde la que se ejecuta es de root y no es escribible por terceros;
* **una única fuente de verdad por responsabilidad** — rutas y constantes en :mod:`paths`, el
  estado y la exclusión mutua en :mod:`runtime`, las revisiones y la frontera de confianza en
  :mod:`gitops`, la consola en :mod:`console`, el helper en :mod:`enforcer` y el laboratorio en
  :mod:`lab`. Los comandos (:mod:`commands`) solo coordinan esas piezas, y ``status``/``verify``
  solo leen.

Reutiliza los mecanismos existentes en vez de duplicarlos: ``linux-launcher.sh`` (entorno Python,
artefacto del frontend, almacenes y arranque de la consola), ``scripts/enforcer_install.sh``
(helper privilegiado), ``scripts/lab_setup.sh`` (namespace del laboratorio) y
``scripts/lab_demo.py`` (verificación funcional contra el helper).
"""

__all__ = ["cli"]
