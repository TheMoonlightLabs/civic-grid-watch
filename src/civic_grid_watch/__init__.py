"""civic-grid-watch: Cross-verified public climate, energy, and grid-intensity toolkit."""

from .sources import (
    fetch_carbon_intensity,
    fetch_generation_mix,
    fetch_open_meteo,
)
from .verifier import (
    VerificationReport,
    verify_grid_weather_snapshot,
    validate_carbon_record,
    validate_weather_record,
)

__all__ = [
    "fetch_carbon_intensity",
    "fetch_generation_mix",
    "fetch_open_meteo",
    "VerificationReport",
    "verify_grid_weather_snapshot",
    "validate_carbon_record",
    "validate_weather_record",
]
