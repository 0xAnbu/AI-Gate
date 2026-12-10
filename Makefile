PYTHON ?= .venv/bin/python
RUFF ?= .venv/bin/ruff
PRE_COMMIT ?= .venv/bin/pre-commit

.PHONY: install install-dev lint format format-check test check features train up bundle bundle-check dashboard dashboard-compat dashboard-lab pre-commit-install pre-commit clean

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

# Dataset de features privado. Requiere los datos del laboratorio en data/.
features:
	$(PYTHON) -m aigate.features.export $(FEATURES_ARGS)

# Clasificador ML desde el artefacto de features. Publica el bundle en models/flow-classifier/.
train:
	$(PYTHON) -m aigate.models.train $(TRAIN_ARGS)

# Instalación y arranque en un comando: .venv, datos públicos de demo y consola.
# Sin sudo y sin reglas de red; toda la lógica vive en el script publicado.
up:
	bash scripts/linux-launcher.sh $(UP_ARGS)

# Consola única (API + SPA compilada, mismo origen y puerto) en 127.0.0.1:8501, como usuario
# ordinario (sin helper, modelo ni corpus: MONITOR/SIMULATE). El artefacto tiene que estar
# compilado: `make bundle` (Node) o la versión empaquetada.
dashboard:
	$(PYTHON) -m aigate.api $(DASHBOARD_ARGS)

# La consola heredada y su alias de módulo se retiraron (ADR-09).
# Este target falla a propósito, con el sustituto, en vez de arrancar una segunda interfaz.
dashboard-compat:
	@echo "make dashboard-compat: la consola heredada se retiró (ADR-09)." >&2
	@echo "Usa 'make dashboard' (API + SPA en un proceso) o 'make up' (instala y arranca)." >&2
	@exit 2

# Artefacto de la consola: compila el frontend y escribe dist/aigate-build.json con los
# hashes de cada fichero y la huella de las fuentes. Sólo se necesita Node para construir.
bundle:
	cd frontend && npm run build

# Integridad y vigencia del artefacto ya compilado, sin Node:
# 0 íntegro y vigente · 3 ausente · 4 incoherente · 5 obsoleto.
bundle-check:
	$(PYTHON) -m aigate.api --check-bundle

# Consola web dentro del laboratorio userns sin sudo (kernel y nft reales): http://127.0.0.1:8599
dashboard-lab:
	$(PYTHON) scripts/userns_lab.py serve --port 8599

pre-commit-install:
	$(PRE_COMMIT) install

pre-commit:
	$(PRE_COMMIT) run --all-files

clean:
	rm -rf .pytest_cache .ruff_cache build dist src/*.egg-info
