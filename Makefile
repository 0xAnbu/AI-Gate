PYTHON ?= .venv/bin/python
RUFF ?= .venv/bin/ruff
PRE_COMMIT ?= .venv/bin/pre-commit

.PHONY: install install-dev lint format format-check test check features train pre-commit-install pre-commit clean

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

pre-commit-install:
	$(PRE_COMMIT) install

pre-commit:
	$(PRE_COMMIT) run --all-files

clean:
	rm -rf .pytest_cache .ruff_cache build dist src/*.egg-info
