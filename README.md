# civic-grid-watch

Cross-verified public climate, energy, and grid carbon-intensity data pipeline, Cloudflare Worker API, and public dashboard.

## Data Sources
- **UK National Grid Carbon Intensity API** (`api.carbonintensity.org.uk`): half-hourly carbon intensity (`gCO2/kWh`) and generation mix (`%` by fuel).
- **Open-Meteo Forecast API** (`api.open-meteo.com`): live temperature (`°C`), 10m wind speed (`km/h`), and direct solar radiation (`W/m²`).

## Structure
- `src/civic_grid_watch/` — Python package (`sources.py`, `verifier.py`, `cli.py`)
- `tests/` — `unittest` suite for schema validation, bounds checking, and anomaly detection
- `worker/index.js` — Cloudflare Worker ES module exposing `/health` and `/api/snapshot`
- `docs/index.html` — Static GitHub Pages dashboard

## Quickstart
```bash
PYTHONPATH=src python3 -m unittest discover -s tests -v
PYTHONPATH=src python3 -m civic_grid_watch.cli --pretty
```
