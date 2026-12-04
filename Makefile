.PHONY: demo validate test check run fetch prune stamps sync-version subscriptions

demo:
	python -m hierarchy demo

validate:
	python -m hierarchy validate

subscriptions:
	python -m hierarchy subscriptions

prune:
	python -m hierarchy prune

test:
	pytest -q

check:
	python -m hierarchy validate && pytest -q && ruff check hierarchy tests && npm test

stamps:
	node dashboard/stamps.mjs

sync-version:
	python scripts/sync_version.py

fetch:
	python -m hierarchy fetch --allow-missing

run:
	python -m hierarchy run
	node dashboard/export.mjs
	python -m hierarchy subscriptions
