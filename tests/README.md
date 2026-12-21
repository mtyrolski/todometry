# Tests

Tests are arranged by runtime boundary:

- `api/` — FastAPI routes and payloads
- `integration/` — launcher and repository scripts
- `unit/` — core, database, dashboard, and data sync
- `macos/` and `windows/` — packaging checks

After [source setup](../README.md#run-from-source), install Chromium once
and run the Python and frontend checks:

```bash
npm --prefix frontend exec -- playwright install chromium
make ci
```

`make ci-python` includes the wheel smoke test and architecture checks.
`make ci-frontend` runs TypeScript, unit tests, the production build and
Playwright browser tests. Native [Android device tests](../docs/ANDROID.md#device-tests)
and [desktop installer checks](../docs/BUILDING.md) run separately.
Use disposable devices or runners for those checks.

Useful focused runs:

```bash
PYTHONPATH=. uv run pytest tests/unit/dashboard -v
PYTHONPATH=. uv run pytest tests/unit/features -v
PYTHONPATH=. uv run pytest tests/api -v
```

Use `make coverage` for the coverage report.
