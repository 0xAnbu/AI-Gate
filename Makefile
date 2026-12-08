PYTHON ?= .venv/bin/python
RUFF ?= .venv/bin/ruff
PRE_COMMIT ?= .venv/bin/pre-commit

.PHONY: install install-dev lint format format-check test check features train up dashboard dashboard-streamlit dashboard-lab tours-export tours-check pre-commit-install pre-commit clean

install:
	$(PYTHON) -m pip install -e .

install-dev:
	$(PYTHON) -m pip install -r requirements-dev.txt
	$(PYTHON) -m pip install -e .

lint:
	$(RUFF) check src tests scripts fixtures

format:
	$(RUFF) format src tests scripts fixtures

format-check:
	$(RUFF) format --check src tests scripts fixtures

test:
	$(PYTHON) -m pytest

check: lint format-check test

# Dataset de features privado (E4). Requiere los datos del laboratorio en data/.
features:
	$(PYTHON) -m aigate.features.export $(FEATURES_ARGS)

# Modelo E5 desde el artefacto de features. Publica el bundle privado en models/flow-classifier/.
train:
	$(PYTHON) -m aigate.models.train $(TRAIN_ARGS)

# Instalación y arranque en un comando (E9.1): .venv, datos públicos de demo y consola.
# Sin sudo y sin reglas de red; toda la lógica vive en el script publicado.
up:
	bash linux-launcher.sh $(UP_ARGS)

# Consola en 127.0.0.1:8501 servida por el servidor único (API + frontend compilado),
# como usuario ordinario (sin helper, modelo ni corpus: MONITOR/SIMULATE).
dashboard:
	$(PYTHON) -m aigate.api $(DASHBOARD_ARGS)

# Adaptador de compatibilidad: la consola Streamlit anterior, retirada en el ticket #28.
dashboard-streamlit:
	$(PYTHON) -m aigate.dashboard $(DASHBOARD_ARGS)

# Consola E8 dentro del laboratorio userns sin sudo (kernel y nft reales): http://127.0.0.1:8599
dashboard-lab:
	$(PYTHON) scripts/e8_userns_lab.py serve --port 8599

# Contenido declarativo de los tutoriales: la consola React consume el JSON, no el módulo Python.
tours-export:
	$(PYTHON) scripts/export_tours.py

tours-check:
	$(PYTHON) scripts/export_tours.py --check

pre-commit-install:
	$(PRE_COMMIT) install

pre-commit:
	$(PRE_COMMIT) run --all-files

clean:
	rm -rf .pytest_cache .ruff_cache build dist src/*.egg-info
