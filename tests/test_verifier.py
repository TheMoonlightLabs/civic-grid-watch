"""Unit tests for civic-grid-watch verifier and schema checks."""

import unittest

from civic_grid_watch.verifier import (
    validate_carbon_record,
    validate_weather_record,
    verify_grid_weather_snapshot,
)


VALID_CARBON = {
    "from": "2026-12-26T13:00Z",
    "to": "2026-12-26T13:30Z",
    "intensity": {"forecast": 37, "actual": 40, "index": "low"},
}

VALID_WEATHER = {
    "latitude": 51.51,
    "longitude": -0.13,
    "current": {
        "time": "2026-12-26T13:30",
        "temperature_2m": 12.6,
        "wind_speed_10m": 25.9,
        "direct_radiation": 1.0,
    },
}

VALID_GENERATION = {
    "from": "2026-12-26T13:00Z",
    "to": "2026-12-26T13:30Z",
    "generationmix": [
        {"fuel": "wind", "perc": 45.0},
        {"fuel": "gas", "perc": 25.0},
        {"fuel": "nuclear", "perc": 20.0},
        {"fuel": "solar", "perc": 10.0},
    ],
}


class TestVerifier(unittest.TestCase):
    def test_valid_snapshot(self):
        report = verify_grid_weather_snapshot(VALID_CARBON, VALID_WEATHER, VALID_GENERATION)
        self.assertTrue(report.ok)
        self.assertEqual(report.checks_failed, 0)
        self.assertGreaterEqual(report.checks_passed, 3)
        self.assertEqual(report.metrics["carbon_actual_gco2_kwh"], 40)
        self.assertEqual(report.metrics["wind_generation_perc"], 45.0)
        self.assertEqual(report.metrics["generation_mix_total_perc"], 100.0)

    def test_out_of_bounds_carbon(self):
        bad = {"from": "x", "to": "y", "intensity": {"forecast": -5, "actual": 2000, "index": "bogus"}}
        errs = validate_carbon_record(bad)
        self.assertEqual(len(errs), 3)

    def test_out_of_bounds_weather(self):
        bad = {"current": {"temperature_2m": 120.0, "wind_speed_10m": -1.0, "direct_radiation": 5000.0}}
        errs = validate_weather_record(bad)
        self.assertEqual(len(errs), 3)

    def test_large_forecast_actual_delta_warning(self):
        skewed = {
            "from": "2026-12-26T13:00Z",
            "to": "2026-12-26T13:30Z",
            "intensity": {"forecast": 40, "actual": 150, "index": "moderate"},
        }
        report = verify_grid_weather_snapshot(skewed, VALID_WEATHER)
        self.assertTrue(report.ok)
        self.assertEqual(len(report.warnings), 1)
        self.assertIn("Large forecast-vs-actual", report.warnings[0])


if __name__ == "__main__":
    unittest.main()
