#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
command -v uv >/dev/null || { echo 'Install uv first.' >&2; exit 1; }
export UV_CACHE_DIR="$PWD/.graphify-uv-cache"
if [[ ! -x .graphify-venv/bin/python ]]; then uv venv .graphify-venv; fi
uv pip install --python .graphify-venv/bin/python 'graphifyy[sql] @ git+https://github.com/Graphify-Labs/graphify.git@7944ad69ac8293b9c39ed345de0f5b47b6b06ab7'
.graphify-venv/bin/graphify --version
# Run code-only with a clean environment, without service credentials.
env -i HOME="$PWD/.graphify-uv-cache" PATH="$PATH" LANG=C.UTF-8 .graphify-venv/bin/graphify extract . --code-only --max-workers 4
