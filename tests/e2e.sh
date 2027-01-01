#!/bin/sh
set -e
cd "$(dirname "$0")/.."
npm test
python3 tests/e2e_run.py