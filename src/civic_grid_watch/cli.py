"""CLI entrypoint for civic-grid-watch."""

from __future__ import annotations

import argparse
import json
import sys

from .sources import fetch_carbon_intensity, fetch_generation_mix, fetch_open_meteo
from .verifier import verify_grid_weather_snapshot


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="civic-grid-watch",
        description="Fetch and cross-verify live UK grid carbon intensity & Open-Meteo weather.",
    )
    parser.add_argument("--lat", type=float, default=51.5074, help="Latitude (default: London)")
    parser.add_argument("--lon", type=float, default=-0.1278, help="Longitude (default: London)")
    parser.add_argument("--pretty", action="store_true", help="Pretty-print JSON output")
    args = parser.parse_args(argv)

    carbon = fetch_carbon_intensity()
    generation = fetch_generation_mix()
    weather = fetch_open_meteo(latitude=args.lat, longitude=args.lon)
    report = verify_grid_weather_snapshot(carbon, weather, generation)

    output = {
        "source": {
            "carbon_from": carbon.get("from"),
            "carbon_to": carbon.get("to"),
            "weather_time": weather.get("current", {}).get("time"),
        },
        "verification": report.to_dict(),
    }
    print(json.dumps(output, indent=2 if args.pretty else None))
    return 0 if report.ok else 1


if __name__ == "__main__":
    sys.exit(main())
