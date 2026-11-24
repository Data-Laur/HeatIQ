# Shortcuts for common tasks. `make help` lists them.
# A Makefile is the lowest-common-denominator task runner: every Linux/macOS
# box has `make`, and it documents "how do I…?" for the next engineer.

PY := backend/.venv/bin/python

.PHONY: help setup dev up down test lint fmt train data build-image

help:  ## Show this help
	@grep -E '^[a-z-]+:.*##' $(MAKEFILE_LIST) | awk -F':.*## ' '{printf "  %-12s %s\n", $$1, $$2}'

setup:  ## Create backend venv + install frontend deps (local, no Docker)
	cd backend && python3.12 -m venv .venv && .venv/bin/pip install -r requirements-dev.txt
	cd frontend && npm ci

up:  ## Start the dev stack in Docker with hot reload
	docker compose up --build

down:  ## Stop the dev stack
	docker compose down

dev:  ## Run API + Vite locally without Docker (two processes)
	(cd backend && .venv/bin/uvicorn app.main:app --reload) & (cd frontend && npm run dev)

test:  ## Run backend tests
	cd backend && .venv/bin/pytest

lint:  ## Lint backend + frontend (what CI runs)
	cd backend && .venv/bin/ruff check . && .venv/bin/ruff format --check .
	cd frontend && npm run lint

fmt:  ## Auto-format backend code
	cd backend && .venv/bin/ruff format . && .venv/bin/ruff check --fix .

data:  ## Regenerate the synthetic sample dataset
	cd backend && .venv/bin/python -m app.data.synthetic --it-mw 2 --days 90 --out ../data/samples/synthetic_small_dc.csv

train:  ## Train the XGBoost model (uses data/samples/frontier.csv if present)
	cd backend && .venv/bin/python -m app.ml.train

build-image:  ## Build the production image locally
	docker build -t heatiq:local .
