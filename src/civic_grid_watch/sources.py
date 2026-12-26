"""Public data source adapters for UK National Grid Carbon Intensity and Open-Meteo."""

from __future__ import annotations

import json
import urllib.request
import urllib.error
from typing import Any, Dict


DEFAULT_TIMEOUT_S = 10


def _get_json(url: str, timeout: int = DEFAULT_TIMEOUT_S) -> Dict[str, Any]:
    req = urllib.request.Request(
        url,
        headers={"Accept": "application/json", "User-Agent": "civic-grid-watch/0.1"},
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        raw = resp.read().decode("utf-8")
        return json.loads(raw)


def fetch_carbon_intensity(timeout: int = DEFAULT_TIMEOUT_S) -> Dict[str, Any]:
    """Fetch current half-hourly UK grid carbon intensity (gCO2/kWh)."""
    payload = _get_json("https://api.carbonintensity.org.uk/intensity", timeout=timeout)
    data = payload.get("data", [])
    if not data:
        raise ValueError("Empty data array from carbonintensity.org.uk/intensity")
    return data[0]


def fetch_generation_mix(timeout: int = DEFAULT_TIMEOUT_S) -> Dict[str, Any]:
    """Fetch current UK electricity generation mix (% by fuel)."""
    payload = _get_json("https://api.carbonintensity.org.uk/generation", timeout=timeout)
    data = payload.get("data")
    if not data:
        raise ValueError("Empty data object from carbonintensity.org.uk/generation")
    return data


def fetch_open_meteo(
    latitude: float = 51.5074,
    longitude: float = -0.1278,
    timeout: int = DEFAULT_TIMEOUT_S,
) -> Dict[str, Any]:
    """Fetch current weather & renewable resource (temp, wind_speed_10m, direct_radiation)."""
    if not (-90.0 <= latitude <= 90.0) or not (-180.0 <= longitude <= 180.0):
        raise ValueError(f"Invalid coordinates: lat={latitude}, lon={longitude}")
    url = (
        "https://api.open-meteo.com/v1/forecast"
        f"?latitude={latitude}&longitude={longitude}"
        "&current=temperature_2m,wind_speed_10m,direct_radiation"
    )
    return _get_json(url, timeout=timeout)
