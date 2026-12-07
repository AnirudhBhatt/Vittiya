# Development Guide

This document describes how to set up, check and change the project. It is maintained by the project author.

## Setup

Requirements: Node.js 20+ and Python 3.11+. See [README.md](README.md#run-locally) for running the
backend and the frontend together.

```bash
cd backend && python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt -r requirements-dev.txt
```

## Checks

Run these before every commit. GitHub Actions runs the same checks on every push and pull request.

```bash
npm run lint                         # oxlint
npm run build                        # TypeScript type check and production build
cd backend && python -m pytest -q    # backend unit tests
```

## Conventions

- **Frontend:** React function components in TypeScript, one folder per feature under
  `src/components/modules/`, shared UI in `src/components/ui/`, API calls only through `src/services/api.ts`.
- **Backend:** one module per domain under `backend/`, routes in `main.py`, async I/O with `httpx`,
  and every third-party call wrapped in `cache.cached` with a time-to-live suited to the source.
- **Live data only:** never fall back to sample or stale values silently. When a source fails, return
  a clear notice and let the screen say so.
- **Secrets:** keys come from environment variables only; update `.env.example` when adding one.
- **Commits:** short imperative subject that says what changed and why, one logical change per commit.

## Project layout

See the folder structure in [README.md](README.md#folder-structure), the endpoint reference in
[docs/API.md](docs/API.md) and the formulas in [docs/ALGORITHMS.md](docs/ALGORITHMS.md).
