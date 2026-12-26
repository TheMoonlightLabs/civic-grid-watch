"""Cross-source verification and schema/bounds checks for grid & weather data."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional


VALID_INTENSITY_INDICES = {"very low", "low", "moderate", "high", "very high"}


@dataclass
class VerificationReport:
    ok: bool
    checks_passed: int
    checks_failed: int
    warnings: List[str] = field(default_factory=list)
    errors: List[str] = field(default_factory=list)
    metrics: Dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> Dict[str, Any]:
        return {
            "ok": self.ok,
            "checks_passed": self.checks_passed,
            "checks_failed": self.checks_failed,
            "warnings": self.warnings,
            "errors": self.errors,
            "metrics": self.metrics,
        }


def validate_carbon_record(record: Dict[str, Any]) -> List[str]:
    """Validate a single carbonintensity.org.uk/intensity record."""
    errors: List[str] = []
    if not isinstance(record, dict):
        return ["Carbon record must be a dict"]

    for key in ("from", "to", "intensity"):
        if key not in record:
            errors.append(f"Missing required key: {key}")

    intensity = record.get("intensity", {})
    if not isinstance(intensity, dict):
        errors.append("intensity field must be a dict")
        return errors

    forecast = intensity.get("forecast")
    actual = intensity.get("actual")
    index = intensity.get("index")

    if forecast is None or not isinstance(forecast, (int, float)) or not (0 <= forecast <= 1500):
        errors.append(f"Invalid forecast intensity: {forecast}")
    if actual is not None and (not isinstance(actual, (int, float)) or not (0 <= actual <= 1500)):
        errors.append(f"Invalid actual intensity: {actual}")
    if index not in VALID_INTENSITY_INDICES:
        errors.append(f"Invalid intensity index: {index}")

    return errors


def validate_weather_record(record: Dict[str, Any]) -> List[str]:
    """Validate an Open-Meteo current weather response."""
    errors: List[str] = []
    if not isinstance(record, dict):
        return ["Weather record must be a dict"]

    current = record.get("current")
    if not isinstance(current, dict):
        return ["Missing or invalid 'current' object in weather record"]

    temp = current.get("temperature_2m")
    wind = current.get("wind_speed_10m")
    rad = current.get("direct_radiation")

    if temp is None or not isinstance(temp, (int, float)) or not (-90 <= temp <= 65):
        errors.append(f"Out-of-bounds temperature_2m: {temp}")
    if wind is None or not isinstance(wind, (int, float)) or not (0 <= wind <= 250):
        errors.append(f"Out-of-bounds wind_speed_10m: {wind}")
    if rad is None or not isinstance(rad, (int, float)) or not (0 <= rad <= 1500):
        errors.append(f"Out-of-bounds direct_radiation: {rad}")

    return errors


def verify_grid_weather_snapshot(
    carbon_record: Dict[str, Any],
    weather_record: Dict[str, Any],
    generation_record: Optional[Dict[str, Any]] = None,
) -> VerificationReport:
    """Cross-verify grid carbon intensity, generation mix, and weather observations."""
    errors: List[str] = []
    warnings: List[str] = []
    passed = 0
    failed = 0

    c_errs = validate_carbon_record(carbon_record)
    if c_errs:
        errors.extend(c_errs)
        failed += 1
    else:
        passed += 1

    w_errs = validate_weather_record(weather_record)
    if w_errs:
        errors.extend(w_errs)
        failed += 1
    else:
        passed += 1

    metrics: Dict[str, Any] = {}

    if not c_errs:
        intensity = carbon_record["intensity"]
        forecast = intensity["forecast"]
        actual = intensity.get("actual")
        metrics["carbon_forecast_gco2_kwh"] = forecast
        metrics["carbon_actual_gco2_kwh"] = actual
        metrics["carbon_index"] = intensity["index"]

        if actual is not None:
            delta = abs(actual - forecast)
            metrics["forecast_actual_delta_gco2"] = delta
            if delta > 80:
                warnings.append(
                    f"Large forecast-vs-actual carbon delta: {delta} gCO2/kWh"
                )
            passed += 1

    if not w_errs:
        current = weather_record["current"]
        metrics["temperature_2m_c"] = current["temperature_2m"]
        metrics["wind_speed_10m_kmh"] = current["wind_speed_10m"]
        metrics["direct_radiation_wm2"] = current["direct_radiation"]

    if generation_record is not None:
        if not isinstance(generation_record, dict):
            errors.append("generation_record must be a dict")
            failed += 1
        else:
            mix = generation_record.get("generationmix", [])
            if not isinstance(mix, list) or not mix:
                errors.append("Invalid or empty generationmix list")
                failed += 1
            else:
                total_perc = sum(
                    float(item.get("perc", 0.0))
                    for item in mix
                    if isinstance(item, dict) and isinstance(item.get("perc"), (int, float))
                )
                metrics["generation_mix_total_perc"] = round(total_perc, 2)
                if not (95.0 <= total_perc <= 105.0):
                    warnings.append(f"Generation mix sum {total_perc:.2f}% outside [95, 105]")
                wind_item = next((m for m in mix if isinstance(m, dict) and m.get("fuel") == "wind"), None)
                if wind_item is not None:
                    metrics["wind_generation_perc"] = wind_item.get("perc")
                passed += 1

    return VerificationReport(
        ok=(failed == 0 and len(errors) == 0),
        checks_passed=passed,
        checks_failed=failed,
        warnings=warnings,
        errors=errors,
        metrics=metrics,
    )
