"""Public data source adapters for UK National Grid Carbon Intensity and Open-Meteo."""

from __future__ import annotations

import json
import re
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


def fetch_world_bank_indicator(
    country_code: str = "GBR",
    indicator: str = "EG.FEC.RNEW.ZS",
    per_page: int = 10,
    timeout: int = DEFAULT_TIMEOUT_S,
) -> Dict[str, Any]:
    """Fetch World Bank Open Data indicator and return the most recent non-null observation."""
    if (
        not country_code
        or not country_code.isascii()
        or not country_code.isalpha()
        or len(country_code) not in (2, 3)
    ):
        raise ValueError(f"Invalid ISO country code: {country_code}")
    if not re.fullmatch(r"[A-Za-z0-9._-]+", indicator):
        raise ValueError(f"Invalid World Bank indicator: {indicator}")
    if not isinstance(per_page, int) or isinstance(per_page, bool) or not (1 <= per_page <= 1000):
        raise ValueError(f"Invalid per_page: {per_page}")
    url = (
        f"https://api.worldbank.org/v2/country/{country_code.upper()}"
        f"/indicator/{indicator}?format=json&per_page={per_page}"
    )
    payload = _get_json(url, timeout=timeout)
    if not isinstance(payload, list) or len(payload) < 2 or not isinstance(payload[1], list):
        raise ValueError("Unexpected World Bank API response format")
    for row in payload[1]:
        if isinstance(row, dict) and row.get("value") is not None:
            return {
                "country": row.get("countryiso3code"),
                "indicator": indicator,
                "year": row.get("date"),
                "value": row.get("value"),
            }
    return {
        "country": country_code.upper(),
        "indicator": indicator,
        "year": None,
        "value": None,
    }
