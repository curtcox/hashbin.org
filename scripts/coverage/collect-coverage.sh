#!/bin/bash
# Unit-test coverage of the Workers' code (settings in vitest.config.js) for the build report.
set -e

npx vitest run --coverage
cp build-reports/coverage/raw/coverage-summary.json build-reports/coverage/data.json
echo "✅ Coverage collected: build-reports/coverage/raw/index.html"
