#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
BACKEND_DIR="$ROOT_DIR/backend"

cd "$BACKEND_DIR"

if [[ ! -d ".venv" ]]; then
  echo "No se encontró backend/.venv. Crea el entorno virtual antes de arrancar."
  exit 1
fi

if [[ ! -x ".venv/bin/python" ]]; then
  echo "No se encontró backend/.venv/bin/python."
  exit 1
fi

".venv/bin/python" -m uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
